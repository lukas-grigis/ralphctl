import { describe, expect, it } from 'vitest';

import { Result } from '@src/domain/result.ts';
import { AbortError } from '@src/domain/value/error/abort-error.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { Task } from '@src/domain/entity/task.ts';
import { markTaskBlocked } from '@src/domain/entity/task-lifecycle.ts';
import type { TaskId } from '@src/domain/value/id/task-id.ts';
import type { EventBus } from '@src/business/observability/event-bus.ts';
import type { AppEvent } from '@src/business/observability/events.ts';
import type { AppendFile } from '@src/business/io/append-file.ts';
import type { TaskRepository } from '@src/domain/repository/task/task-repository.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';
import { legacyGitWorktreeRef } from '@src/integration/io/git-operations.ts';
import { gitRescueRef } from '@src/integration/io/git-ref-rescue.ts';
import { createRunner } from '@src/application/chain/run/runner.ts';
import { sequential } from '@src/application/chain/build/sequential.ts';
import type { Element, ElementResult } from '@src/application/chain/element.ts';
import type { TraceEntry } from '@src/application/chain/trace.ts';
import type { ImplementCtx } from '@src/application/flows/implement/ctx.ts';
import type { ImplementDeps } from '@src/application/flows/implement/deps.ts';
import type { RepoExecConfig } from '@src/application/flows/implement/leaves/resolve-repo.ts';
import { decidePriorWork } from '@src/domain/entity/task-prior-work.ts';
import { quarantineStashMessage } from '@src/domain/value/quarantine-stash-message.ts';
import { dependencyGateLeaf } from '@src/application/flows/implement/leaves/dependency-gate.ts';
import { settleAttemptLeaf } from '@src/application/flows/implement/leaves/settle-attempt.ts';
import { startAttemptLeaf } from '@src/application/flows/implement/leaves/start-attempt.ts';
import {
  buildWorktreeBranch,
  createFoldQueue,
  worktreePathFor,
  type BuildWaveBranchesDeps,
  type FoldQueue,
} from '@src/application/flows/implement/wave-branch.ts';
import {
  absolutePath,
  commitSha,
  FIXED_LATER,
  makeDoneTask,
  makePlannedSprint,
  makeTodoTask,
} from '@tests/fixtures/domain.ts';
import { noopLogger } from '@tests/fixtures/noop-logger.ts';
import {
  abortLandsIn,
  attemptSettlesForRetry,
  commitLandsIn,
  fakeGitRecordingCwd,
  recordingTaskRepo,
  turnEndedBlocked,
} from '@tests/fixtures/implement-parallel.ts';

/**
 * Regression coverage for the parallel-path data-loss fix: a task that ends `blocked` inside a
 * worktree used to have its rejected diff force-deleted (`git worktree remove --force`) with
 * nothing quarantined first, and — on a fold conflict — the very branch ref its `blockedReason`
 * pointed at was then also deleted (`git branch -D`). These tests pin, at the `buildWorktreeBranch`
 * seam (real for production, fake only at the git-runner boundary):
 *
 *  - a blocked task with an actual rejected diff gets that diff stashed OUT OF THE WORKTREE before
 *    the worktree is removed, with the recovery pointer recorded on the task and journaled;
 *  - the throwaway branch ref survives cleanup whenever the task ends blocked (fold conflict OR a
 *    self-block), regardless of whether there was anything to stash;
 *  - a task that settles normally (`done`) is completely unaffected — same cleanup as before.
 */

const repo: RepoExecConfig = { path: absolutePath('/repos/main'), name: 'main-repo' };
const PROGRESS = absolutePath('/tmp/sprint/progress.md');

const stubBus = (events: AppEvent[] = []): EventBus => ({
  publish: (e) => events.push(e),
  subscribe: () => () => {},
});

/** Capturing AppendFile — records every (path, text) append for journal-pointer assertions. */
const capturingAppend = (): { fn: AppendFile; appended: Array<{ path: string; text: string }> } => {
  const appended: Array<{ path: string; text: string }> = [];
  return {
    appended,
    fn: async (path, text) => {
      appended.push({ path: String(path), text });
      return Result.ok(undefined);
    },
  };
};

const makeDeps = (
  runner: GitRunner,
  taskRepo: TaskRepository,
  appendFile: AppendFile,
  eventBus: EventBus = stubBus(),
  journalMutex: FoldQueue = createFoldQueue()
): BuildWaveBranchesDeps => ({
  implement: {
    gitRunner: runner,
    taskRepo,
    appendFile,
    logger: noopLogger,
    clock: () => FIXED_LATER,
    eventBus,
    journalMutex,
  } as unknown as ImplementDeps,
  eventBus,
  foldQueue: createFoldQueue(),
});

const runBranch = async (
  element: Element<ImplementCtx>,
  base: ImplementCtx
): Promise<{ status: string; ctx: ImplementCtx }> => {
  const runner = createRunner<ImplementCtx>({ id: 'branch', element, initialCtx: base });
  await runner.start();
  return { status: runner.status, ctx: runner.ctx };
};

const sprint = makePlannedSprint();

// `genEvalTurn` is deliberately NOT a `baseCtx` field: `forkCtx` clears it (per-task scratch) the
// instant the branch forks, so only what the FAKE subchain below stamps on its RETURNED ctx (the
// same place the real `generator` leaf stamps it, mid-subchain) can ever reach the fold step.
//
// `progressFile` is likewise deliberately NOT a `baseCtx` field — this is the production shape:
// `ImplementCtx.progressFile` is never populated anywhere in the real implement chain (nothing
// writes it; the ONLY production seed for the top-level ctx is `{ sprintId }`, and the prologue
// never stamps it either). `buildWorktreeBranch` takes it as an explicit PARAMETER instead (see
// `PROGRESS` passed at each call site below) precisely so the quarantine step below does not
// depend on a ctx field production never sets.
const baseCtx = (tasks: readonly Task[]): ImplementCtx => ({
  sprintId: sprint.id,
  sprint,
  tasks,
});

/** A fake subchain that settles `taskId` blocked and stamps `ctx.genEvalTurn` — an own self-block. */
const selfBlockingSubchain = (
  taskId: Task['id'],
  reason: string,
  genEvalTurn: number
): ((worktreeRepo: RepoExecConfig) => Element<ImplementCtx>) => {
  return () => ({
    name: `fake-self-block-${String(taskId)}`,
    async execute(ctx): Promise<ElementResult<ImplementCtx>> {
      const current = ctx.tasks?.find((t) => t.id === taskId);
      if (current === undefined) throw new Error('test setup: task missing from ctx');
      const blocked = markTaskBlocked(current, reason, 'own');
      if (!blocked.ok) throw blocked.error;
      const tasks = (ctx.tasks ?? []).map((t) => (t.id === taskId ? blocked.value : t));
      return Result.ok({ ctx: { ...ctx, tasks, genEvalTurn }, trace: [] });
    },
  });
};

/**
 * A fake subchain that settles `taskId` `done` — the fold step then decides done/conflict. An
 * optional `genEvalTurn` simulates the real `generator` leaf having bumped the turn counter before
 * landing the commit (production shape for a task that reaches `done`).
 */
const doneSubchain = (
  taskId: Task['id'],
  genEvalTurn?: number
): ((worktreeRepo: RepoExecConfig) => Element<ImplementCtx>) => {
  return () => ({
    name: `fake-done-${String(taskId)}`,
    async execute(ctx): Promise<ElementResult<ImplementCtx>> {
      const done: Task = { ...makeDoneTask(), id: taskId };
      const tasks = (ctx.tasks ?? []).map((t) => (t.id === taskId ? done : t));
      return Result.ok({ ctx: { ...ctx, tasks, ...(genEvalTurn !== undefined ? { genEvalTurn } : {}) }, trace: [] });
    },
  });
};

const branchDeleteCount = (calls: Array<{ cwd: string; args: string[] }>, ref: string): number =>
  calls.filter((c) => c.args[0] === 'branch' && c.args[1] === '-D' && c.args[2] === ref).length;

/** Whether anything was pushed onto the stash — a read-only `stash list` doesn't count. */
const stashPushed = (calls: Array<{ cwd: string; args: string[] }>): boolean =>
  calls.some((c) => c.args[0] === 'stash' && c.args[1] === 'push');

describe('wave-branch worktree teardown — blocked-task quarantine + branch retention', () => {
  it('appends the quarantine breadcrumb under the journal mutex (a sibling may be mid read-modify-write)', async () => {
    const task = makeTodoTask();
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: true });
    const inner = createFoldQueue();
    let held = false;
    const journalMutex: FoldQueue = {
      run: (fn) =>
        inner.run(async () => {
          held = true;
          try {
            return await fn();
          } finally {
            held = false;
          }
        }),
    };
    const heldAtAppend: boolean[] = [];
    const append: AppendFile = async () => {
      heldAtAppend.push(held);
      return Result.ok(undefined);
    };
    const deps = makeDeps(git.runner, recordingTaskRepo(), append, stubBus(), journalMutex);

    const branch = buildWorktreeBranch(
      deps,
      repo,
      task,
      wt,
      'ralphctl/s1/wt-mutex',
      PROGRESS,
      selfBlockingSubchain(task.id, 'verify failed', 1)
    );
    await runBranch(branch, baseCtx([task]));

    expect(heldAtAppend).toEqual([true]);
  });

  it('own self-block with a dirty worktree: stashes into the WORKTREE, records the pointer, keeps the branch ref', async () => {
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-selfblock';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: true });
    const taskRepo = recordingTaskRepo();
    const append = capturingAppend();
    const deps = makeDeps(git.runner, taskRepo, append.fn);

    const branch = buildWorktreeBranch(
      deps,
      repo,
      task,
      wt,
      ref,
      PROGRESS,
      selfBlockingSubchain(task.id, 'verify failed: 2 tests red', 2)
    );
    const { status, ctx } = await runBranch(branch, baseCtx([task]));

    expect(status).toBe('completed');
    const settled = ctx.tasks?.find((t) => t.id === task.id);
    expect(settled?.status).toBe('blocked');

    const message = quarantineStashMessage(sprint.id, task.id);
    // Stashed FROM THE WORKTREE (not repo.path) — the whole point of the fix.
    const stashCall = git.calls.find((c) => c.args[0] === 'stash' && c.args[1] === 'push');
    expect(stashCall).toBeDefined();
    expect(stashCall?.cwd).toBe(String(wt));
    expect(stashCall?.cwd).not.toBe(String(repo.path));
    expect(stashCall?.args).toStrictEqual(['stash', 'push', '-u', '-m', message]);

    // The recovery pointer was persisted (record-quarantine) AND folded back into the returned ctx —
    // otherwise the epilogue's later tasks.json write would clobber the persisted pointer.
    expect(taskRepo.calls).toBe(1);
    expect(settled?.quarantinedDiff?.stashMessage).toBe(message);
    expect((settled as { blockedReason: string }).blockedReason).toContain('verify failed: 2 tests red');

    // Durable journal breadcrumb, same as the serial path's leaf.
    expect(append.appended).toHaveLength(1);
    expect(append.appended[0]?.path).toBe(String(PROGRESS));
    expect(append.appended[0]?.text).toContain(message);

    // Worktree removed, but the branch ref survives — only the ONE defensive pre-delete
    // (`setupWorktree`'s leaked-ref guard) ran, not a second one from cleanup.
    expect(git.calls.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove' && c.args[2] === '--force')).toBe(
      true
    );
    expect(branchDeleteCount(git.calls, ref)).toBe(1);
  });

  it('own self-block with a CLEAN worktree: stash no-ops, no pointer recorded, branch ref still kept', async () => {
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-selfblock-clean';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: false });
    const taskRepo = recordingTaskRepo();
    const append = capturingAppend();
    const deps = makeDeps(git.runner, taskRepo, append.fn);

    const branch = buildWorktreeBranch(
      deps,
      repo,
      task,
      wt,
      ref,
      PROGRESS,
      selfBlockingSubchain(task.id, 'baseline broken', 1)
    );
    const { status, ctx } = await runBranch(branch, baseCtx([task]));

    expect(status).toBe('completed');
    const settled = ctx.tasks?.find((t) => t.id === task.id);
    expect(settled?.status).toBe('blocked');
    // Clean tree → `gitStashPush` never issues the actual `stash push` subcommand.
    expect(git.calls.some((c) => c.args[0] === 'stash' && c.args[1] === 'push')).toBe(false);
    expect(taskRepo.calls).toBe(0);
    expect(append.appended).toHaveLength(0);
    // blockedReason unchanged and no pointer recorded.
    expect((settled as { blockedReason: string }).blockedReason).toBe('baseline broken');

    // The branch-retention decision is independent of whether anything was actually stashed.
    expect(branchDeleteCount(git.calls, ref)).toBe(1);
  });

  it('fold conflict: keeps the branch ref (the only place the settled commits live); stash attempt no-ops on the clean tree', async () => {
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-conflict';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ foldConflict: true }); // dirty defaults false — worktree is clean.
    const taskRepo = recordingTaskRepo();
    const append = capturingAppend();
    const events: AppEvent[] = [];
    const deps = makeDeps(git.runner, taskRepo, append.fn, stubBus(events));

    // `genEvalTurn: 2` mirrors production: the subchain ran turns and committed BEFORE the fold
    // conflict re-blocked the already-`done` task, so the zero-turn discriminant does NOT skip this
    // — the quarantine IS attempted (see the `status` assertion below) and no-ops because the
    // worktree's own tree is clean (everything was already committed by the subchain).
    const branch = buildWorktreeBranch(deps, repo, task, wt, ref, PROGRESS, doneSubchain(task.id, 2));
    const { status, ctx } = await runBranch(branch, baseCtx([task]));

    expect(status).toBe('completed');
    const settled = ctx.tasks?.find((t) => t.id === task.id);
    expect(settled?.status).toBe('blocked');
    expect((settled as { blockedReason: string }).blockedReason).toContain('fold conflict');
    // The fold conflict is announced exactly once, at the fold step that decided it.
    const blockedEvents = events.filter((e) => e.type === 'task-blocked');
    expect(blockedEvents).toHaveLength(1);
    expect(blockedEvents[0]).toMatchObject({ taskId: String(task.id), blockKind: 'own', at: FIXED_LATER });
    expect(blockedEvents[0]).toMatchObject({ reason: expect.stringMatching(/^fold conflict/) });

    expect(git.calls.some((c) => c.args[0] === 'status')).toBe(true); // the dirty-tree check ran…
    expect(stashPushed(git.calls)).toBe(false); // …but found nothing to stash.
    // The fold records its own block; no quarantine pointer follows it.
    expect(taskRepo.saved.map((t) => t.status)).toEqual(['blocked']);
    expect(taskRepo.saved[0]?.quarantinedDiff).toBeUndefined();
    expect(append.appended).toHaveLength(0);

    expect(git.calls.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove')).toBe(true);
    // The ref is what the blockedReason points at — deleting it here would strand verified,
    // committed work in the reflog. Only the pre-add defensive delete ran.
    expect(branchDeleteCount(git.calls, ref)).toBe(1);
  });

  it('a task that settles done is unaffected — cleanup still deletes the throwaway branch ref', async () => {
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-done';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd();
    const taskRepo = recordingTaskRepo();
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);

    const branch = buildWorktreeBranch(deps, repo, task, wt, ref, PROGRESS, doneSubchain(task.id));
    const { status, ctx } = await runBranch(branch, baseCtx([task]));

    expect(status).toBe('completed');
    expect(ctx.tasks?.find((t) => t.id === task.id)?.status).toBe('done');
    expect(stashPushed(git.calls)).toBe(false);
    // The only write is the fold recording the landed task.
    expect(taskRepo.saved.map((t) => t.status)).toEqual(['done']);
    // Pre-add defensive delete AND the post-cleanup delete both ran — regression guard: a normal,
    // non-blocked task's branch cleanup is completely unaffected by this fix.
    expect(branchDeleteCount(git.calls, ref)).toBe(2);
  });

  it('quarantine reads progressFile off the buildWorktreeBranch PARAMETER, never off ctx — the production wiring', async () => {
    // Regression fence for the fix that made this parallel-path quarantine reachable in
    // production at all: `ImplementCtx.progressFile` is never populated anywhere in the real
    // implement chain (the launcher seeds the top-level ctx with `{ sprintId }` only), so a
    // version of `withWorktree` that derives `progressFile` off the settled ctx is structurally
    // dead code no matter how faithfully a test's `baseCtx` happens to omit the field. Proving
    // that goes further than merely omitting it: stamp a DECOY path onto ctx.progressFile (a fold
    // conflict / self-block never clears it — it rides straight through) and assert the journal
    // breadcrumb landed on the CONSTRUCTOR argument, not the decoy.
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-wiring';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: true });
    const taskRepo = recordingTaskRepo();
    const append = capturingAppend();
    const deps = makeDeps(git.runner, taskRepo, append.fn);

    const decoyProgressFile = absolutePath('/should-not-be-used/progress.md');
    const ctxWithDecoy: ImplementCtx = { ...baseCtx([task]), progressFile: decoyProgressFile };

    const branch = buildWorktreeBranch(
      deps,
      repo,
      task,
      wt,
      ref,
      PROGRESS,
      selfBlockingSubchain(task.id, 'verify failed: wiring check', 1)
    );
    const { status, ctx } = await runBranch(branch, ctxWithDecoy);

    expect(status).toBe('completed');
    const settled = ctx.tasks?.find((t) => t.id === task.id);
    expect(settled?.status).toBe('blocked');
    // The stash still ran (proves quarantine actually fired, not merely no-oped).
    expect(git.calls.some((c) => c.args[0] === 'stash' && c.args[1] === 'push')).toBe(true);
    // The journal breadcrumb — and hence `runQuarantineBlockedDiff`'s `opts.progressFile` — used
    // the CONSTRUCTOR parameter, never the decoy value that was sitting right there on ctx.
    expect(append.appended).toHaveLength(1);
    expect(append.appended[0]?.path).toBe(String(PROGRESS));
    expect(append.appended[0]?.path).not.toBe(String(decoyProgressFile));
  });

  it('a user abort landing between the subchain returning and the fold step STILL quarantines the dirty diff, and the AbortError still propagates', async () => {
    // Regression: on abort, the quarantine used to be skipped while `cleanupWorktree`'s force-remove ran
    // unconditionally — destroying an already-settled, already-persisted block's rejected diff for
    // no reason. `foldStep` (`worktree-fold.ts`) checks `signal?.aborted` FIRST, before it even
    // looks at the task's status, so a blocked task — which never reaches real fold work — still
    // turns the branch's OVERALL result into `Result.error(AbortError)` once the signal fires in
    // the tail between the subchain returning and the fold step running. This fakes exactly that
    // tail: the subchain settles the task `blocked` (one turn ran, dirty tree), fires the abort,
    // and still returns ok — the abort landed after its last leaf's own signal check — so the
    // teardown reads the settled ctx off `buildWorktreeBranch`'s `onSettled` side-channel. An abort
    // landing INSIDE the subchain is a different window (the subchain itself errors); see the
    // persisted-state tests below.
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-abort-blocked';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: true });
    const taskRepo = recordingTaskRepo();
    const append = capturingAppend();
    const deps = makeDeps(git.runner, taskRepo, append.fn);
    const controller = new AbortController();

    const selfBlockThenAbort = (): ((worktreeRepo: RepoExecConfig) => Element<ImplementCtx>) => () => ({
      name: 'fake-self-block-then-abort',
      async execute(ctx): Promise<ElementResult<ImplementCtx>> {
        const current = ctx.tasks?.find((t) => t.id === task.id);
        if (current === undefined) throw new Error('test setup: task missing from ctx');
        const blocked = markTaskBlocked(current, 'verify failed: aborted mid-teardown', 'own');
        if (!blocked.ok) throw blocked.error;
        const tasks = (ctx.tasks ?? []).map((t) => (t.id === task.id ? blocked.value : t));
        // Fire the abort the instant the subchain settles — before the fold step ever runs, so
        // the branch's overall result becomes `Result.error(AbortError)`.
        controller.abort();
        return Result.ok({ ctx: { ...ctx, tasks, genEvalTurn: 1 }, trace: [] });
      },
    });

    const branch = buildWorktreeBranch(deps, repo, task, wt, ref, PROGRESS, selfBlockThenAbort());
    const result = await branch.execute(baseCtx([task]), controller.signal);

    // The AbortError propagates verbatim — it is never swallowed or converted into a `completed` /
    // `blocked` outcome by the quarantine step.
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.error).toBeInstanceOf(AbortError);

    // The quarantine ran anyway: the rejected diff was stashed OUT OF THE WORKTREE, the recovery
    // pointer was persisted, and the journal breadcrumb was written — exactly as the non-abort
    // self-block case above, because quarantine is pure local git work with no signal-aware
    // waiting of its own (see `runQuarantineBlockedDiff`'s docstring).
    const message = quarantineStashMessage(sprint.id, task.id);
    const stashCall = git.calls.find((c) => c.args[0] === 'stash' && c.args[1] === 'push');
    expect(stashCall).toBeDefined();
    expect(stashCall?.cwd).toBe(String(wt));
    expect(taskRepo.calls).toBe(1);
    expect(append.appended).toHaveLength(1);
    expect(append.appended[0]?.text).toContain(message);

    // Cleanup still ran (force-removed the worktree) — but the branch ref survives, same as any
    // other blocked task, so the retained ref + the stash together are the recovery path.
    expect(git.calls.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove' && c.args[2] === '--force')).toBe(
      true
    );
    expect(branchDeleteCount(git.calls, ref)).toBe(1);
  });

  it('a subchain that THROWS still tears the worktree down, and the ORIGINAL error propagates', async () => {
    // Regression: the teardown used to read a definite-assignment `let result!` before running
    // cleanup. The chain primitives re-throw every non-DomainError verbatim (`leaf.ts`) and
    // `buildSubchain` is constructed inside the body, so a projection bug anywhere in the per-task
    // subchain leaves that `result` unassigned — the read then raised
    // `TypeError: Cannot read properties of undefined (reading 'ok')`, which BOTH replaced the real
    // error AND skipped `cleanupWorktree`. The stranded `wt-<task>` dir + ref then wedged every
    // later launch of the task in `git worktree add` until an operator removed them by hand.
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-throw';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd();
    const taskRepo = recordingTaskRepo([task]);
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);

    const throwingSubchain = (): Element<ImplementCtx> => ({
      name: 'fake-throwing-subchain',
      execute(): Promise<ElementResult<ImplementCtx>> {
        throw new Error('projection bug');
      },
    });

    const branch = buildWorktreeBranch(deps, repo, task, wt, ref, PROGRESS, throwingSubchain);

    // The ORIGINAL error, not a TypeError from the teardown reading an unassigned result.
    await expect(branch.execute(baseCtx([task]))).rejects.toThrow('projection bug');

    // …and the worktree was still force-removed, so the next launch can recreate it.
    expect(git.calls.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove' && c.args[2] === '--force')).toBe(
      true
    );
    // The ref is kept: a throw means the fold never completed, so anything the subchain had already
    // committed lives on this ref alone (only `setupWorktree`'s defensive pre-delete ran).
    expect(branchDeleteCount(git.calls, ref)).toBe(1);
  });

  it('a teardown that THROWS on the success path runs exactly once — it never re-enters through the throw arm', async () => {
    // Regression: the settled-path teardown used to sit INSIDE the try that guards the body, so a
    // raw throw out of the teardown itself (`onTrace` / `taskRepo` / `appendFile` / the git runner —
    // the same class the throw arm exists for) was caught by that arm and ran the WHOLE teardown a
    // second time, with `result` lost: a second `git stash push` against a now-clean tree, a second
    // `worktree remove` against a removed dir, and `keepBranchRefReason` flipped to
    // `fold-incomplete` on a branch whose ref should have been deleted.
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-teardown-throw';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const removeCalls: string[] = [];
    const git = fakeGitRecordingCwd();
    const runner: GitRunner = {
      async run(cwd, args) {
        if (args[0] === 'worktree' && args[1] === 'remove') {
          removeCalls.push(String(cwd));
          // A raw throw, not a `Result.error`: this is what an adapter blowing up looks like.
          throw new Error('git spawn exploded');
        }
        return git.runner.run(cwd, args);
      },
    };
    const deps = makeDeps(runner, recordingTaskRepo(), capturingAppend().fn);

    const branch = buildWorktreeBranch(deps, repo, task, wt, ref, PROGRESS, doneSubchain(task.id));

    // The teardown's own error propagates verbatim — nothing re-runs and re-throws in its place.
    await expect(branch.execute(baseCtx([task]))).rejects.toThrow('git spawn exploded');
    expect(removeCalls).toHaveLength(1);
  });

  it('an abort between a task settling done and its fold KEEPS the ref that holds the unfolded commits', async () => {
    // Regression: `foldStep` returns `abortedStep` on an already-aborted signal BEFORE folding, so
    // the branch's overall result is `Result.error(AbortError)` while the task itself settled
    // `done` — its verified commits are on THIS ref and nowhere else (nothing folded them onto the
    // sprint branch, and `captureDurableFold` skips a non-completed branch, so the epilogue rewrites
    // the task back to its pre-wave status). Cleanup used to delete the ref anyway, orphaning that
    // work and paying a full generator/evaluator spend to redo it on the next launch.
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-abort-done';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd();
    const taskRepo = recordingTaskRepo();
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);
    const controller = new AbortController();

    const doneThenAbort = (): Element<ImplementCtx> => ({
      name: 'fake-done-then-abort',
      async execute(ctx): Promise<ElementResult<ImplementCtx>> {
        const done: Task = { ...makeDoneTask(), id: task.id };
        const tasks = (ctx.tasks ?? []).map((t) => (t.id === task.id ? done : t));
        // Fire the abort the instant the subchain settles — the fold step never gets to fold.
        controller.abort();
        return Result.ok({ ctx: { ...ctx, tasks, genEvalTurn: 2 }, trace: [] });
      },
    });

    const branch = buildWorktreeBranch(deps, repo, task, wt, ref, PROGRESS, doneThenAbort);
    const result = await branch.execute(baseCtx([task]), controller.signal);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.error).toBeInstanceOf(AbortError);
    // The fold really did not run…
    expect(git.calls.some((c) => c.args[0] === 'merge')).toBe(false);
    // …the worktree was still removed…
    expect(git.calls.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove')).toBe(true);
    // …and the ref survived: only `setupWorktree`'s defensive pre-delete ran, never a cleanup one.
    expect(branchDeleteCount(git.calls, ref)).toBe(1);
    // Nothing to quarantine — the task settled `done`, not `blocked`.
    expect(stashPushed(git.calls)).toBe(false);
    expect(taskRepo.calls).toBe(0);
  });
});

/**
 * The abort window INSIDE the per-task subchain. The real subchain is `sequential` / `loop` all the
 * way down, and `settle-attempt` (which persists `blocked`) is followed by more leaves —
 * append-learnings, progress-journal, the uninstall leaves. An abort that lands in any of them makes
 * the whole subchain return `Result.error(AbortError)`, so no settled ctx ever reaches the teardown.
 * The persisted task is then the only record of how the task ended, and the teardown must read it
 * before `git worktree remove --force` destroys the diff.
 *
 * These subchains are built from the real `sequential` / `leaf` primitives and the real
 * start-attempt / settle-attempt / dependency-gate leaves, so they return exactly what production
 * returns once the signal fires.
 */
describe('wave-branch worktree teardown — abort inside the subchain, after the block is persisted', () => {
  const BLOCK_REASON = 'verify script failed: 3 tests red';

  /** Stand-in for a post-settle leaf that must never run once the abort landed. */
  const mustNotRun = (name: string, ran: { value: boolean }): Element<ImplementCtx> => ({
    name,
    async execute(ctx): Promise<ElementResult<ImplementCtx>> {
      ran.value = true;
      return Result.ok({ ctx, trace: [] });
    },
  });

  const startAttempt = (taskRepo: TaskRepository, id: TaskId): Element<ImplementCtx> =>
    startAttemptLeaf({ taskRepo, clock: () => FIXED_LATER, logger: noopLogger, eventBus: stubBus() }, id);

  const collectTrace = (): { onTrace: (entry: TraceEntry) => void; entries: TraceEntry[] } => {
    const entries: TraceEntry[] = [];
    return { entries, onTrace: (entry) => entries.push(entry) };
  };

  const worktreeRemoved = (calls: Array<{ cwd: string; args: string[] }>): boolean =>
    calls.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove');

  it('an abort landing in a post-settle leaf still quarantines the persisted block and keeps the ref', async () => {
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-abort-post-settle';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: true });
    const taskRepo = recordingTaskRepo([task]);
    const append = capturingAppend();
    const events: AppEvent[] = [];
    const bus = stubBus(events);
    const deps = makeDeps(git.runner, taskRepo, append.fn, bus);
    const controller = new AbortController();
    const journalRan = { value: false };

    const subchain = (): Element<ImplementCtx> =>
      sequential<ImplementCtx>(`task-${String(task.id)}`, [
        startAttempt(taskRepo, task.id),
        turnEndedBlocked(BLOCK_REASON),
        settleAttemptLeaf(
          { taskRepo, clock: () => FIXED_LATER, logger: noopLogger, eventBus: bus },
          { cwd: wt },
          task.id
        ),
        abortLandsIn(`append-learnings-${String(task.id)}`, controller),
        mustNotRun(`progress-journal-${String(task.id)}`, journalRan),
      ]);

    const branch = buildWorktreeBranch(deps, repo, task, wt, ref, PROGRESS, subchain);
    const result = await branch.execute(baseCtx([task]), controller.signal);

    // The subchain really did error out mid-way — no settled ctx reached the teardown.
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.error).toBeInstanceOf(AbortError);
    expect(journalRan.value).toBe(false);

    // Quarantined from the worktree anyway, off the persisted `blocked` row.
    const message = quarantineStashMessage(sprint.id, task.id);
    const stashCall = git.calls.find((c) => c.args[0] === 'stash' && c.args[1] === 'push');
    expect(stashCall?.cwd).toBe(String(wt));
    expect(stashCall?.args).toStrictEqual(['stash', 'push', '-u', '-m', message]);
    const lastWrite = taskRepo.saved.at(-1);
    expect(lastWrite?.status).toBe('blocked');
    expect((lastWrite as { blockedReason: string }).blockedReason).toContain(BLOCK_REASON);
    expect(lastWrite?.quarantinedDiff?.stashMessage).toBe(message);
    expect(append.appended).toHaveLength(1);
    expect(append.appended[0]?.text).toContain(message);

    // The stash was pushed BEFORE the worktree was removed, and the ref survives.
    const stashIdx = git.calls.findIndex((c) => c.args[0] === 'stash' && c.args[1] === 'push');
    const removeIdx = git.calls.findIndex((c) => c.args[0] === 'worktree' && c.args[1] === 'remove');
    expect(stashIdx).toBeGreaterThanOrEqual(0);
    expect(removeIdx).toBeGreaterThan(stashIdx);
    expect(branchDeleteCount(git.calls, ref)).toBe(1);

    // Settle announced the block; the teardown's pointer write did not announce it again.
    expect(events.filter((e) => e.type === 'task-blocked')).toHaveLength(1);
  });

  it('an abort before the task blocked stashes the unfinished work — the persisted task is still in progress', async () => {
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-abort-mid-attempt';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: true });
    const taskRepo = recordingTaskRepo([task]);
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);
    const controller = new AbortController();

    const subchain = (): Element<ImplementCtx> =>
      sequential<ImplementCtx>(`task-${String(task.id)}`, [
        startAttempt(taskRepo, task.id),
        abortLandsIn(`generator-${String(task.id)}`, controller),
      ]);

    const branch = buildWorktreeBranch(deps, repo, task, wt, ref, PROGRESS, subchain);
    const result = await branch.execute(baseCtx([task]), controller.signal);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.error).toBeInstanceOf(AbortError);
    expect(taskRepo.saved.at(-1)?.status).toBe('in_progress');
    // Unfinished work is saved under the task's key, where the next launch looks for it.
    const message = quarantineStashMessage(sprint.id, task.id);
    expect(taskRepo.saved.at(-1)?.quarantinedDiff?.stashMessage).toBe(message);
    const pushIdx = git.calls.findIndex((c) => c.args[0] === 'stash' && c.args[1] === 'push');
    expect(git.calls[pushIdx]).toStrictEqual({ cwd: String(wt), args: ['stash', 'push', '-u', '-m', message] });
    expect(git.calls.findIndex((c) => c.args[0] === 'worktree' && c.args[1] === 'remove')).toBeGreaterThan(pushIdx);
    expect(worktreeRemoved(git.calls)).toBe(true);
    // The fold never ran, so the ref is kept for whatever the attempt may have committed.
    expect(branchDeleteCount(git.calls, ref)).toBe(1);
  });

  it('a block this branch reached without opening an attempt is not quarantined', async () => {
    // The dependency gate blocks before any attempt starts, so nothing in this worktree is AI work —
    // a dirty tree here is setup-script output, not a rejected diff.
    const blockedPrerequisite = markTaskBlocked(makeTodoTask({ name: 'prerequisite' }), 'verify red', 'own');
    if (!blockedPrerequisite.ok) throw blockedPrerequisite.error;
    const prerequisite = blockedPrerequisite.value;
    const task = makeTodoTask({ name: 'dependent', dependsOn: [prerequisite.id] });
    const ref = 'ralphctl/s1/wt-abort-upstream';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: true });
    const taskRepo = recordingTaskRepo([prerequisite, task]);
    const append = capturingAppend();
    const deps = makeDeps(git.runner, taskRepo, append.fn);
    const controller = new AbortController();

    const subchain = (): Element<ImplementCtx> =>
      sequential<ImplementCtx>(`task-${String(task.id)}`, [
        dependencyGateLeaf({ taskRepo, logger: noopLogger }, task.id),
        abortLandsIn(`task-runnable-${String(task.id)}`, controller),
      ]);

    const branch = buildWorktreeBranch(deps, repo, task, wt, ref, PROGRESS, subchain);
    const result = await branch.execute(baseCtx([prerequisite, task]), controller.signal);

    expect(result.ok).toBe(false);
    expect(taskRepo.saved.at(-1)).toMatchObject({ id: task.id, status: 'blocked', blockKind: 'upstream' });
    expect(stashPushed(git.calls)).toBe(false);
    expect(append.appended).toHaveLength(0);
    expect(worktreeRemoved(git.calls)).toBe(true);
    expect(branchDeleteCount(git.calls, ref)).toBe(1);
  });

  it('a failed task lookup leaves a dirty worktree on disk, and the AbortError still propagates', async () => {
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-lookup-fails';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: true });
    const lookupError = new StorageError({ subCode: 'io', message: 'tasks.json unreadable' });
    const taskRepo = recordingTaskRepo([task], { fails: lookupError });
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);
    const controller = new AbortController();
    const trace = collectTrace();

    const subchain = (): Element<ImplementCtx> =>
      sequential<ImplementCtx>(`task-${String(task.id)}`, [abortLandsIn('uninstall-skills', controller)]);

    const branch = buildWorktreeBranch(deps, repo, task, wt, ref, PROGRESS, subchain);
    const result = await branch.execute(baseCtx([task]), controller.signal, trace.onTrace);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.error).toBeInstanceOf(AbortError);
    // Nothing destroyed and nothing invented: no remove, no stash, no ref delete past setup's own.
    expect(worktreeRemoved(git.calls)).toBe(false);
    expect(stashPushed(git.calls)).toBe(false);
    expect(branchDeleteCount(git.calls, ref)).toBe(1);
    // The skipped cleanup is visible on the trace, carrying the lookup failure.
    const cleanup = trace.entries.find((e) => e.elementName === `worktree-cleanup-${String(task.id)}`);
    expect(cleanup).toMatchObject({ status: 'failed', error: lookupError });
  });

  it('a task lookup that throws is handled the same way, and the original AbortError still propagates', async () => {
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-lookup-throws';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: true });
    const taskRepo = recordingTaskRepo([task], { throws: new Error('adapter exploded') });
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);
    const controller = new AbortController();

    const subchain = (): Element<ImplementCtx> =>
      sequential<ImplementCtx>(`task-${String(task.id)}`, [abortLandsIn('uninstall-skills', controller)]);

    const branch = buildWorktreeBranch(deps, repo, task, wt, ref, PROGRESS, subchain);
    const result = await branch.execute(baseCtx([task]), controller.signal);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.error).toBeInstanceOf(AbortError);
    expect(worktreeRemoved(git.calls)).toBe(false);
    expect(branchDeleteCount(git.calls, ref)).toBe(1);
  });

  it('a failed task lookup on a clean worktree removes it as usual and keeps the ref', async () => {
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-lookup-fails-clean';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: false });
    const taskRepo = recordingTaskRepo([task], { fails: new StorageError({ subCode: 'io', message: 'unreadable' }) });
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);
    const controller = new AbortController();

    const subchain = (): Element<ImplementCtx> =>
      sequential<ImplementCtx>(`task-${String(task.id)}`, [abortLandsIn('uninstall-skills', controller)]);

    const branch = buildWorktreeBranch(deps, repo, task, wt, ref, PROGRESS, subchain);
    const result = await branch.execute(baseCtx([task]), controller.signal);

    expect(result.ok).toBe(false);
    expect(stashPushed(git.calls)).toBe(false);
    expect(worktreeRemoved(git.calls)).toBe(true);
    expect(branchDeleteCount(git.calls, ref)).toBe(1);
  });
});

/**
 * A branch cut short (abort, error, throw) before its attempt committed leaves the persisted task
 * `in_progress` and the worktree holding the only copy of the work: what the generator wrote, or a
 * diff `restore-blocked-diff` popped, whose stash entry the pop dropped. Without a stash the
 * teardown's `worktree remove --force` destroys it.
 *
 * Which branch had something to lose is decided from the persisted task: an attempt opened by this
 * branch, with no commit recorded on it.
 */
describe('wave-branch worktree teardown — interrupted before the attempt committed', () => {
  const startAttempt = (taskRepo: TaskRepository, id: TaskId): Element<ImplementCtx> =>
    startAttemptLeaf({ taskRepo, clock: () => FIXED_LATER, logger: noopLogger, eventBus: stubBus() }, id);

  const interruptedMidGenerator = (
    taskRepo: TaskRepository,
    task: Task,
    controller: AbortController,
    beforeAbort: ReadonlyArray<Element<ImplementCtx>> = []
  ): (() => Element<ImplementCtx>) => {
    return () =>
      sequential<ImplementCtx>(`task-${String(task.id)}`, [
        startAttempt(taskRepo, task.id),
        ...beforeAbort,
        abortLandsIn(`generator-${String(task.id)}`, controller),
      ]);
  };

  const indexOf = (calls: Array<{ cwd: string; args: string[] }>, a: string, b: string): number =>
    calls.findIndex((c) => c.args[0] === a && c.args[1] === b);

  it('re-stashes the restored diff from the worktree before removing it, and the AbortError still propagates', async () => {
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-restored-abort';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const message = quarantineStashMessage(sprint.id, task.id);
    const git = fakeGitRecordingCwd({ dirty: true, stashList: [{ messages: [message] }] });
    const taskRepo = recordingTaskRepo([task]);
    const append = capturingAppend();
    const deps = makeDeps(git.runner, taskRepo, append.fn);
    const controller = new AbortController();

    const branch = buildWorktreeBranch(
      deps,
      repo,
      task,
      wt,
      ref,
      PROGRESS,
      interruptedMidGenerator(taskRepo, task, controller)
    );
    const result = await branch.execute(baseCtx([task]), controller.signal);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.error).toBeInstanceOf(AbortError);

    const push = git.calls.find((c) => c.args[0] === 'stash' && c.args[1] === 'push');
    expect(push?.cwd).toBe(String(wt));
    expect(push?.args).toStrictEqual(['stash', 'push', '-u', '-m', message]);
    expect(indexOf(git.calls, 'worktree', 'remove')).toBeGreaterThan(indexOf(git.calls, 'stash', 'push'));

    // The task isn't blocked: it stays in progress, points at the stash, and the journal is untouched.
    expect(taskRepo.saved.at(-1)?.status).toBe('in_progress');
    expect(taskRepo.saved.at(-1)?.quarantinedDiff).toMatchObject({ stashMessage: message, entries: 1 });
    expect(taskRepo.saved.some((t) => t.status === 'blocked')).toBe(false);
    expect(append.appended).toHaveLength(0);
    expect(branchDeleteCount(git.calls, ref)).toBe(1);
  });

  it('never touches the stash when the branch completes', async () => {
    const task = makeTodoTask();
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: true });
    const taskRepo = recordingTaskRepo([task]);
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);

    const branch = buildWorktreeBranch(
      deps,
      repo,
      task,
      wt,
      'ralphctl/s1/wt-completes',
      PROGRESS,
      doneSubchain(task.id)
    );
    await runBranch(branch, baseCtx([task]));

    expect(git.calls.some((c) => c.args[0] === 'stash')).toBe(false);
    expect(indexOf(git.calls, 'worktree', 'remove')).toBeGreaterThan(indexOf(git.calls, 'worktree', 'add'));
  });

  it('stashes the new work on top of an older entry the attempt never popped', async () => {
    const task = makeTodoTask();
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const message = quarantineStashMessage(sprint.id, task.id);
    const git = fakeGitRecordingCwd({
      dirty: true,
      stashList: [{ messages: [message, 'ralphctl/s1/other/blocked-diff', message] }],
    });
    const taskRepo = recordingTaskRepo([task]);
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);
    const controller = new AbortController();

    const branch = buildWorktreeBranch(
      deps,
      repo,
      task,
      wt,
      'ralphctl/s1/wt-still-stashed',
      PROGRESS,
      interruptedMidGenerator(taskRepo, task, controller)
    );
    const result = await branch.execute(baseCtx([task]), controller.signal);

    expect(result.ok).toBe(false);
    expect(stashPushed(git.calls)).toBe(true);
    expect(taskRepo.saved.at(-1)?.quarantinedDiff).toMatchObject({ stashMessage: message, entries: 2 });
    expect(git.calls.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove')).toBe(true);
  });

  describe('when the branch holds commits nothing folded', () => {
    const base = 'a'.repeat(40);
    const sha = commitSha('c0ffee'.padEnd(40, '0'));
    const committedThenCut = async (git: ReturnType<typeof fakeGitRecordingCwd>, ref: string) => {
      const task = makeTodoTask();
      const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
      const taskRepo = recordingTaskRepo([task]);
      const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);
      const controller = new AbortController();
      const committed = commitLandsIn(`commit-task-${String(task.id)}`, taskRepo, sprint.id, task.id, sha);
      const subchain = interruptedMidGenerator(taskRepo, task, controller, [committed]);
      const branch = buildWorktreeBranch(deps, repo, task, wt, ref, PROGRESS, subchain);
      const result = await branch.execute(baseCtx([task]), controller.signal);
      expect(result.ok).toBe(false);
      expect(taskRepo.saved.at(-1)?.attempts.at(-1)?.commitSha).toBe(sha);
      return { task, wt, taskRepo };
    };
    const inWorktree = (git: ReturnType<typeof fakeGitRecordingCwd>, wt: string): string[] =>
      git.calls.filter((c) => c.cwd === wt && c.args[0] !== 'status').map((c) => c.args.slice(0, 2).join(' '));

    it('stashes them with the uncommitted work and drops the ref, which holds nothing more', async () => {
      const ref = 'ralphctl/s1/wt-committed';
      const git = fakeGitRecordingCwd({
        dirty: true,
        uniqueCommits: { [ref]: 1 },
        stashList: [{ messages: [] }],
      });

      const { task, wt, taskRepo } = await committedThenCut(git, ref);

      expect(git.calls.find((c) => c.args[0] === 'update-ref')).toStrictEqual({
        cwd: String(wt),
        args: ['update-ref', '--no-deref', 'HEAD', base],
      });
      expect(inWorktree(git, String(wt)).slice(0, 2)).toStrictEqual(['update-ref --no-deref', 'stash push']);
      expect(taskRepo.saved.at(-1)?.quarantinedDiff?.stashMessage).toBe(quarantineStashMessage(sprint.id, task.id));
      const removedAt = indexOf(git.calls, 'worktree', 'remove');
      expect(git.calls.slice(removedAt).some((c) => c.args.join(' ') === `branch -D ${ref}`)).toBe(true);
    });

    it('puts the worktree back on its branch when the stash refuses them, and keeps both', async () => {
      const ref = 'ralphctl/s1/wt-committed-refused';
      const git = fakeGitRecordingCwd({ dirty: true, uniqueCommits: { [ref]: 1 }, stashPushFails: 'fatal: no space' });

      const { wt } = await committedThenCut(git, ref);

      expect(git.calls.at(-1)).toStrictEqual({
        cwd: String(wt),
        args: ['symbolic-ref', 'HEAD', `refs/heads/${ref}`],
      });
      expect(indexOf(git.calls, 'worktree', 'remove')).toBe(-1);
    });
  });

  it('re-stashes when the attempt popped one entry and an older one is still under the key', async () => {
    const task = makeTodoTask();
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const message = quarantineStashMessage(sprint.id, task.id);
    // The attempt popped the newer of two entries; the push puts one back on top.
    const git = fakeGitRecordingCwd({ dirty: true, stashList: [{ messages: [message, message] }] });
    const taskRepo = recordingTaskRepo([task]);
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);
    const controller = new AbortController();

    const branch = buildWorktreeBranch(
      deps,
      repo,
      task,
      wt,
      'ralphctl/s1/wt-older-entry',
      PROGRESS,
      interruptedMidGenerator(taskRepo, task, controller)
    );
    const result = await branch.execute(baseCtx([task]), controller.signal);

    expect(result.ok).toBe(false);
    const push = git.calls.find((c) => c.args[0] === 'stash' && c.args[1] === 'push');
    expect(push?.cwd).toBe(String(wt));
    expect(push?.args).toStrictEqual(['stash', 'push', '-u', '-m', message]);
    expect(indexOf(git.calls, 'worktree', 'remove')).toBeGreaterThan(indexOf(git.calls, 'stash', 'push'));
  });

  it('replaces an earlier start-fresh decision with a pointer to the work just saved', async () => {
    const undecided = makeTodoTask();
    const message = quarantineStashMessage(sprint.id, undecided.id);
    const task = decidePriorWork(undecided, { choice: 'fresh', stashMessage: message }, FIXED_LATER);
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: true, stashList: [{ messages: [message, message] }] });
    const taskRepo = recordingTaskRepo([task]);
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);
    const controller = new AbortController();

    const branch = buildWorktreeBranch(
      deps,
      repo,
      task,
      wt,
      'ralphctl/s1/wt-both-entries',
      PROGRESS,
      interruptedMidGenerator(taskRepo, task, controller)
    );
    const result = await branch.execute(baseCtx([task]), controller.signal);

    expect(result.ok).toBe(false);
    expect(stashPushed(git.calls)).toBe(true);
    // The decision was about the older diff; kept, it would leave the new work unused next launch.
    expect(taskRepo.saved.at(-1)?.quarantinedDiff).toMatchObject({ stashMessage: message, entries: 2 });
    expect(taskRepo.saved.at(-1)?.quarantinedDiff?.nextAttempt).toBeUndefined();
    expect(git.calls.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove')).toBe(true);
  });

  it('re-stashes when an earlier attempt committed but the interrupted last attempt did not', async () => {
    const task = makeTodoTask();
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const message = quarantineStashMessage(sprint.id, task.id);
    // Attempt 1 popped one entry and committed it; attempt 2 popped the other and was interrupted.
    const git = fakeGitRecordingCwd({ dirty: true, stashList: [{ messages: [message, message] }, { messages: [] }] });
    const taskRepo = recordingTaskRepo([task]);
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);
    const controller = new AbortController();
    const sha = commitSha('c0ffee'.padEnd(40, '0'));
    const firstAttempt = [
      commitLandsIn(`commit-task-${String(task.id)}`, taskRepo, sprint.id, task.id, sha),
      attemptSettlesForRetry(taskRepo, sprint.id, task.id, FIXED_LATER),
      startAttempt(taskRepo, task.id),
    ];

    const branch = buildWorktreeBranch(
      deps,
      repo,
      task,
      wt,
      'ralphctl/s1/wt-second-attempt',
      PROGRESS,
      interruptedMidGenerator(taskRepo, task, controller, firstAttempt)
    );
    const result = await branch.execute(baseCtx([task]), controller.signal);

    expect(result.ok).toBe(false);
    const persisted = taskRepo.saved.at(-1);
    expect(persisted?.status).toBe('in_progress');
    expect(persisted?.attempts.map((a) => a.commitSha)).toStrictEqual([sha, undefined]);
    const push = git.calls.find((c) => c.args[0] === 'stash' && c.args[1] === 'push');
    expect(push?.args).toStrictEqual(['stash', 'push', '-u', '-m', message]);
    expect(indexOf(git.calls, 'worktree', 'remove')).toBeGreaterThan(indexOf(git.calls, 'stash', 'push'));
  });

  it('pushes nothing for an interrupted branch that never opened an attempt', async () => {
    const task = makeTodoTask();
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const message = quarantineStashMessage(sprint.id, task.id);
    const git = fakeGitRecordingCwd({ dirty: true, stashList: [{ messages: [message] }, { messages: [] }] });
    const taskRepo = recordingTaskRepo([task]);
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);
    const controller = new AbortController();

    const subchain = (): Element<ImplementCtx> =>
      sequential<ImplementCtx>(`task-${String(task.id)}`, [
        abortLandsIn(`install-skills-${String(task.id)}`, controller),
      ]);

    const branch = buildWorktreeBranch(deps, repo, task, wt, 'ralphctl/s1/wt-no-attempt', PROGRESS, subchain);
    const result = await branch.execute(baseCtx([task]), controller.signal);

    expect(result.ok).toBe(false);
    expect(stashPushed(git.calls)).toBe(false);
    expect(git.calls.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove')).toBe(true);
  });

  it('keeps the worktree when the stash push fails, and the AbortError still propagates', async () => {
    const task = makeTodoTask();
    const ref = 'ralphctl/s1/wt-push-fails';
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: true, stashPushFails: 'fatal: bad object refs/stash' });
    const taskRepo = recordingTaskRepo([task]);
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);
    const controller = new AbortController();
    const entries: TraceEntry[] = [];

    const branch = buildWorktreeBranch(
      deps,
      repo,
      task,
      wt,
      ref,
      PROGRESS,
      interruptedMidGenerator(taskRepo, task, controller)
    );
    const result = await branch.execute(baseCtx([task]), controller.signal, (entry) => entries.push(entry));

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.error).toBeInstanceOf(AbortError);
    // Nothing destroyed: no remove, no ref delete past setup's own, no pointer to a stash that isn't there.
    expect(taskRepo.saved.at(-1)?.quarantinedDiff).toBeUndefined();
    expect(git.calls.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove')).toBe(false);
    expect(branchDeleteCount(git.calls, ref)).toBe(1);
    const cleanup = entries.find((e) => e.elementName === `worktree-cleanup-${String(task.id)}`);
    expect(cleanup?.status).toBe('failed');
    expect(cleanup?.error?.message).toContain('bad object refs/stash');
  });

  it('still records the pointer, without a size, when the stash cannot be listed after the push', async () => {
    const task = makeTodoTask();
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd({ dirty: true, stashList: [{ failsWith: 'fatal: not a git repository' }] });
    const taskRepo = recordingTaskRepo([task]);
    const deps = makeDeps(git.runner, taskRepo, capturingAppend().fn);
    const controller = new AbortController();

    const branch = buildWorktreeBranch(
      deps,
      repo,
      task,
      wt,
      'ralphctl/s1/wt-list-fails',
      PROGRESS,
      interruptedMidGenerator(taskRepo, task, controller)
    );
    const result = await branch.execute(baseCtx([task]), controller.signal);

    expect(result.ok).toBe(false);
    expect(stashPushed(git.calls)).toBe(true);
    expect(taskRepo.saved.at(-1)?.quarantinedDiff).toStrictEqual({
      stashMessage: quarantineStashMessage(sprint.id, task.id),
    });
    expect(git.calls.some((c) => c.args[0] === 'worktree' && c.args[1] === 'remove')).toBe(true);
  });
});

describe('wave-branch worktree setup — a leftover ref with unlanded commits is moved aside, never deleted', () => {
  type GitOpts = Parameters<typeof fakeGitRecordingCwd>[0];
  const setupWith = async (gitOpts: GitOpts | ((task: Task) => GitOpts), ref: string) => {
    const task = makeTodoTask({ name: 'land the thing' });
    const wt = worktreePathFor(absolutePath('/data/sprints/s1'), task.id);
    const git = fakeGitRecordingCwd(typeof gitOpts === 'function' ? gitOpts(task) : gitOpts);
    const taskRepo = recordingTaskRepo();
    const append = capturingAppend();
    const events: AppEvent[] = [];
    let subchainRan = false;
    const subchain = (worktreeRepo: RepoExecConfig): Element<ImplementCtx> => {
      const inner = doneSubchain(task.id)(worktreeRepo);
      return {
        name: inner.name,
        async execute(ctx, signal, onTrace) {
          subchainRan = true;
          return inner.execute(ctx, signal, onTrace);
        },
      };
    };
    const deps = makeDeps(git.runner, taskRepo, append.fn, stubBus(events));
    const branch = buildWorktreeBranch(deps, repo, task, wt, ref, PROGRESS, subchain);
    const run = await runBranch(branch, baseCtx([task]));
    const addIdx = git.calls.findIndex((c) => c.args[0] === 'worktree' && c.args[1] === 'add');
    const rescue = gitRescueRef(String(sprint.id), String(task.id), FIXED_LATER);
    return { ...run, task, git, taskRepo, append, events, addIdx, rescue, subchainRan: () => subchainRan };
  };

  const deletedBefore = (calls: Array<{ args: string[] }>, ref: string, idx: number): boolean =>
    calls.slice(0, idx).some((c) => c.args[0] === 'branch' && c.args[1] === '-D' && c.args[2] === ref);

  it('renames the kept ref under ralphctl-rescue/, warns, journals, then creates the worktree', async () => {
    const ref = 'ralphctl-wt/s1/kept';
    const r = await setupWith({ uniqueCommits: { [ref]: 2 } }, ref);

    expect(r.status).toBe('completed');
    expect(r.addIdx).toBeGreaterThan(0);
    const renameIdx = r.git.calls.findIndex(
      (c) => c.args[0] === 'branch' && c.args[1] === '-m' && c.args[2] === ref && c.args[3] === r.rescue
    );
    expect(renameIdx).toBeGreaterThanOrEqual(0);
    expect(renameIdx).toBeLessThan(r.addIdx);
    expect(deletedBefore(r.git.calls, ref, r.addIdx)).toBe(false);
    expect(r.events).toContainEqual(
      expect.objectContaining({
        type: 'banner-show',
        id: `ref-rescued-${String(r.task.id)}`,
        tier: 'warn',
        message: `kept 2 unlanded commit(s) of "land the thing" as ${r.rescue} — cherry-pick to recover`,
      })
    );
    expect(r.append.appended).toEqual([
      {
        path: String(PROGRESS),
        text: `\n_Task land the thing: 2 verified commit(s) on \`${ref}\` were not on the sprint branch — moved to \`${r.rescue}\` (recover with \`git cherry-pick\`)._\n`,
      },
    ]);
  });

  it('moves a legacy-shaped ref aside the same way', async () => {
    const legacyOf = (task: Task): string => legacyGitWorktreeRef(String(sprint.id), String(task.id));
    const r = await setupWith((task) => ({ uniqueCommits: { [legacyOf(task)]: 1 } }), 'ralphctl-wt/s1/current');

    expect(r.status).toBe('completed');
    const renamed = r.git.calls.find((c) => c.args[0] === 'branch' && c.args[1] === '-m');
    expect(renamed?.args).toStrictEqual(['branch', '-m', legacyOf(r.task), r.rescue]);
    expect(deletedBefore(r.git.calls, legacyOf(r.task), r.addIdx)).toBe(false);
  });

  it('deletes a leftover ref the sprint branch already has, with no banner or journal line', async () => {
    const ref = 'ralphctl-wt/s1/landed';
    const r = await setupWith({}, ref);

    expect(deletedBefore(r.git.calls, ref, r.addIdx)).toBe(true);
    expect(r.git.calls.some((c) => c.args[0] === 'branch' && c.args[1] === '-m')).toBe(false);
    expect(r.events.some((e) => e.type === 'banner-show')).toBe(false);
    expect(r.append.appended).toEqual([]);
  });

  it('fails the setup and leaves the task untouched when the ref cannot be moved aside', async () => {
    const ref = 'ralphctl-wt/s1/stuck';
    const r = await setupWith({ uniqueCommits: { [ref]: 3 }, renameFails: true }, ref);

    expect(r.status).toBe('failed');
    expect(r.addIdx).toBe(-1);
    expect(r.subchainRan()).toBe(false);
    expect(r.taskRepo.calls).toBe(0);
    expect(r.git.calls.some((c) => c.args[0] === 'branch' && c.args[1] === '-D')).toBe(false);
    expect(r.events.some((e) => e.type === 'banner-show')).toBe(false);
    expect(r.append.appended).toEqual([]);
  });
});
