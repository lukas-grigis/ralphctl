import { Result } from '@src/domain/result.ts';
import { type RecordQuarantineOutput, recordQuarantineUseCase } from '@src/business/task/record-quarantine.ts';
import type { Logger } from '@src/business/observability/logger.ts';
import type { AppendFile } from '@src/business/io/append-file.ts';
import type { BlockedTask } from '@src/domain/entity/task.ts';
import type { TaskId } from '@src/domain/value/id/task-id.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import type { DiffStat } from '@src/domain/value/diff-stat.ts';
import type { UpdateTask } from '@src/domain/repository/task/update-task.ts';
import { InvalidStateError } from '@src/domain/value/error/invalid-state-error.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import type { Element } from '@src/application/chain/element.ts';
import { leaf } from '@src/application/chain/build/leaf.ts';
import { gitStashInspect, gitStashPush } from '@src/integration/io/git-stash.ts';
import { quarantineStashMessage } from '@src/domain/value/quarantine-stash-message.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';
import { renderQuarantineBreadcrumb } from '@src/business/sprint/journal-structure.ts';
import type { ImplementCtx } from '@src/application/flows/implement/ctx.ts';
import { newestStashEntry } from '@src/application/flows/implement/leaves/_shared/stash-entry.ts';
import type { FoldQueue } from '@src/application/flows/implement/wave-branch.ts';

/**
 * Quarantine the rejected working-tree diff of a task that just settled `blocked` on the SERIAL
 * implement path — so the shared sprint worktree is clean again before the next task's sub-chain
 * runs.
 *
 * ## The bug this closes
 *
 * `settle-attempt`'s dirty-tree guardrail DELIBERATELY exempts the block path: a self-blocked task
 * leaves its rejected diff in place so the operator (or a future attempt) can inspect it. A per-task
 * git WORKTREE (the parallel path) is safe from CROSS-TASK contamination that way — each task has its
 * own tree — but the serial path runs every task in ONE shared tree. Nothing cleaned the tree between
 * tasks, so:
 *
 *  1. the next task's `git add -A` commit swept task A's rejected diff into task B's commit;
 *  2. A's leftovers flipped B's pre-verify red, B's red post-verify was attributed `baseline-broken`
 *     (no block set) and the corrupt commit landed even on a red tree;
 *  3. the evaluator's primary input (the uncommitted working-tree diff) was equally contaminated.
 *
 * Stashing A's diff (untracked included, via `-u`) restores the invariant the prologue's one-shot
 * preflight assumes: between tasks the tree is clean.
 *
 * Worktree isolation does NOT mean the parallel path needs no quarantine of its own, though: a
 * worktree that ends up `blocked` still gets force-removed by `worktree-teardown.ts`'s
 * `cleanupWorktree`, which destroys that same rejected diff unless it too was quarantined first.
 * `worktree-teardown.ts`'s `teardownWorktree` (run from `wave-branch.ts`'s `withWorktree`) calls
 * {@link runQuarantineBlockedDiff} directly, outside the chain, ahead of the removal, for exactly
 * this reason — see that file.
 *
 * ## Placement & guard
 *
 * Spliced AFTER the attempt loop, BEFORE the terminal `uninstall-skills` leaf, so the terminal leaf
 * stays the subchain's last element (the TUI's task-completion detector keys on it). Gated by a
 * SYNCHRONOUS chain guard at the call site: it runs only when the settled task (read from
 * `ctx.tasks` — `settle-attempt` clears `ctx.currentTask`) is `blocked`, and only on the serial
 * path (the call site splices it only when `worktree` is unset). The guard does NOT
 * probe the tree — the leaf's own `gitStashPush` no-ops on a clean tree, so the dirty-tree check is
 * an effect of the operation, not a precondition.
 *
 * Upstream-blocked dependents never reach here (the dependency gate + body guard skip the whole
 * subchain body), so a dependency block can't trigger a spurious stash. The escalation-retry path
 * keeps the task `in_progress` (not `blocked`), so the guard skips it too.
 *
 * ## Best-effort by design
 *
 * Quarantine is cleanup that runs AFTER the block already settled and persisted. A git failure here
 * must NOT abort the run — the block is real regardless, and aborting would strand every later task.
 * So a stash / record failure is logged and the leaf returns `Result.ok`. `AbortError` stays the one
 * exception: the leaf framework checks `signal?.aborted` around the use case, so a mid-run cancel
 * surfaces as an `aborted` trace entry verbatim — this best-effort swallow only ever catches the
 * `StorageError` a git call returns, never an abort.
 */
export interface QuarantineBlockedDiffLeafDeps {
  readonly gitRunner: GitRunner;
  readonly taskRepo: UpdateTask;
  readonly appendFile: AppendFile;
  /** The journal's read-modify-write mutex: a breadcrumb landing inside a sibling branch's rewrite would be lost. */
  readonly journalMutex: FoldQueue;
  readonly logger: Logger;
}

export interface QuarantineBlockedDiffLeafOpts {
  /** The shared sprint worktree the just-blocked task ran (and dirtied) against. */
  readonly cwd: AbsolutePath;
  /**
   * Sprint journal the recovery pointer is ALSO appended to. The `quarantinedDiff` fact is cleared
   * once a restore consumes the entry, and an operator can edit `tasks.json`; the journal line is an
   * append-only harness artifact that keeps the stash discoverable either way.
   */
  readonly progressFile: AbsolutePath;
}

export interface QuarantineInput {
  readonly task: BlockedTask;
  readonly sprintId: SprintId;
}

/**
 * Size, entry count and exact entry of what was just stashed under `message`, for the card, the
 * unblock question and the restore. Best-effort: a failed read records the pointer without them.
 */
export const measureQuarantine = async (
  runner: GitRunner,
  cwd: AbsolutePath,
  message: string,
  log: Logger
): Promise<{ readonly stat?: DiffStat; readonly entries?: number; readonly entry?: string }> => {
  const inspected = await gitStashInspect(runner, cwd, message);
  if (!inspected.ok) {
    log.warn('could not measure the quarantined diff — recording the pointer without a size', {
      stashMessage: message,
      error: inspected.error.message,
    });
    return {};
  }
  const { entries, newest } = inspected.value;
  if (newest === undefined) return {};
  const entry = await newestStashEntry(runner, cwd, message);
  if (!entry.ok) {
    log.warn('could not read which stash entry was just saved — the pointer names only its message', {
      stashMessage: message,
      error: entry.error.message,
    });
  }
  return { stat: newest.stat, entries, ...(entry.ok && entry.value !== undefined ? { entry: entry.value } : {}) };
};

/**
 * Core quarantine operation — stash the rejected diff (`git stash push -u` under the deterministic
 * message), record the durable `quarantinedDiff` pointer, and append the journal breadcrumb. Shared
 * by the in-chain leaf below (the serial path, via `useCase.execute`) AND by the parallel path's
 * `worktree-teardown.ts`, which calls this directly — outside the chain — from the worktree-teardown
 * sequence, BEFORE `git worktree remove --force` destroys the worktree's working tree. `opts.cwd`
 * must be the worktree path in that case: worktrees share `.git` with the main repo, so a stash
 * pushed there is stored in the shared object database and survives the worktree's removal (see
 * `worktree-teardown.ts` for the verification this relies on).
 *
 * Never returns `Result.error` — every failure (stash push, record, journal append) is logged at
 * `warn` and swallowed as `Result.ok(undefined)`; see the module docstring above for the best-effort
 * rationale. `AbortError` is a non-concern here: this function performs no signal-aware waiting of
 * its own, and callers that need abort-awareness check `signal?.aborted` before calling it.
 */
export const runQuarantineBlockedDiff = async (
  deps: QuarantineBlockedDiffLeafDeps,
  opts: QuarantineBlockedDiffLeafOpts,
  input: QuarantineInput,
  taskId: TaskId
): Promise<Result<RecordQuarantineOutput | undefined, DomainError>> => {
  const log = deps.logger.named('task.quarantine-blocked-diff');
  const message = quarantineStashMessage(input.sprintId, taskId);

  const stashed = await gitStashPush(deps.gitRunner, opts.cwd, message);
  if (!stashed.ok) {
    // Best-effort: the block already settled + persisted. A failed stash must not abort the
    // run (that would strand every later task); log and proceed leaving the tree as-is. The
    // next task's preflight clean-check / commit still surfaces a genuinely-dirty tree.
    log.warn('quarantine stash failed — proceeding without cleaning the tree', {
      taskId: String(taskId),
      cwd: String(opts.cwd),
      error: stashed.error.message,
    });
    return Result.ok(undefined);
  }
  // Clean tree → nothing to quarantine. The leaf is a no-op (no repo write); the next task
  // inherits a clean tree exactly as the prologue's one-shot preflight assumes.
  if (!stashed.value.stashed) return Result.ok(undefined);

  const measured = await measureQuarantine(deps.gitRunner, opts.cwd, message, log);
  const recorded = await recordQuarantineUseCase({
    task: input.task,
    sprintId: input.sprintId,
    stashMessage: message,
    ...measured,
    taskRepo: deps.taskRepo,
    logger: deps.logger,
  });
  if (!recorded.ok) {
    // The diff IS safely stashed; only the pointer-write failed. Still best-effort — log the
    // recovery message so the stash isn't lost to the operator even without the persisted line.
    log.warn('quarantine stash succeeded but recording the pointer failed', {
      taskId: String(taskId),
      stashMessage: message,
      error: recorded.error.message,
    });
    return Result.ok(undefined);
  }
  // `warn`, not `info`: an operator watching logs should see every captured rejected diff on
  // either path, not just the persisted pointer.
  log.warn('blocked task’s uncommitted work quarantined to git stash', {
    taskId: String(taskId),
    stashMessage: message,
  });
  // Append-only pointer next to the task fact. Shared renderer keeps the breadcrumb in the
  // exact shape the inline cap recognises and pins. Best-effort like everything here.
  const journalLine = renderQuarantineBreadcrumb(recorded.value.name, message);
  const appended = await deps.journalMutex.run(() => deps.appendFile(opts.progressFile, journalLine));
  if (!appended.ok) {
    log.warn('quarantine pointer journal append failed', {
      taskId: String(taskId),
      error: appended.error.message,
    });
  }
  return Result.ok(recorded.value);
};

export const quarantineBlockedDiffLeaf = (
  deps: QuarantineBlockedDiffLeafDeps,
  opts: QuarantineBlockedDiffLeafOpts,
  taskId: TaskId
): Element<ImplementCtx> =>
  leaf<ImplementCtx, QuarantineInput, RecordQuarantineOutput | undefined>(`quarantine-blocked-diff-${String(taskId)}`, {
    useCase: {
      execute: (input): Promise<Result<RecordQuarantineOutput | undefined, DomainError>> =>
        runQuarantineBlockedDiff(deps, opts, input, taskId),
    },
    input: (ctx): QuarantineInput => {
      const task = ctx.tasks?.find((t) => t.id === taskId);
      // The guard already asserted this task is `blocked`; a mismatch here is a ctx-shape bug
      // (programmer error) — surface it as a failed trace entry rather than stashing blindly.
      if (task === undefined || task.status !== 'blocked') {
        throw new InvalidStateError({
          entity: 'chain',
          currentState: task === undefined ? 'missing' : task.status,
          attemptedAction: `quarantine-blocked-diff-${String(taskId)}`,
          message: `quarantine-blocked-diff-${String(taskId)}: expected a settled blocked task on ctx.tasks`,
        });
      }
      return { task, sprintId: ctx.sprintId };
    },
    output: (ctx, out) => {
      // No write (clean tree, stash failure, or record failure) → ctx untouched. On a recorded
      // quarantine, fold the updated task back into ctx.tasks so downstream readers
      // (save-tasks epilogue, TUI) see the recovery pointer.
      if (out === undefined) return ctx;
      return {
        ...ctx,
        tasks: (ctx.tasks ?? []).map((t) => (t.id === out.id ? out : t)),
      };
    },
    label: 'Stash blocked diff',
    internal: true,
  });

/**
 * Synchronous guard predicate for the quarantine splice: true when the task settled `blocked` AND
 * at least one gen-eval turn actually ran. Read from `ctx.tasks` (the settled copy
 * `settle-attempt` writes back) because `settle-attempt` clears `ctx.currentTask`. The
 * escalation-retry path leaves the task `in_progress`, so this is false and the guard skips — no
 * spurious stash. Defensive on a missing task (false → skip).
 *
 * THE ZERO-TURN DISCRIMINANT (`ctx.genEvalTurn !== undefined`) is load-bearing: a task blocked by
 * pre-task-verify before any AI work (red baseline → operator 'skip' / non-interactive hard
 * block) has NO rejected AI diff — whatever dirties the tree is the OPERATOR's, possibly WIP they
 * explicitly chose to keep at the dirty-tree preflight. Stashing it would silently override that
 * choice, mislabel their work as a task-attributed "rejected diff", and change every later task's
 * baseline mid-run. `settle-attempt` deliberately does not clear `genEvalTurn` (only
 * `start-attempt` resets it per attempt), so an unset counter here is precisely "the final
 * attempt ran zero turns" — any earlier attempt's AI work was either committed or blocked that
 * same attempt with `genEvalTurn ≥ 1`.
 *
 * A zero-turn block never holds restored AI work either: `restore-blocked-diff` pops a quarantined
 * diff only past pre-task-verify, when a generator turn is guaranteed to follow (see
 * `restoreBeforeFirstTurn`), so a block that ran zero turns — pre-task-verify's, or any earlier
 * one — always leaves that diff untouched in its stash.
 *
 * `AbortError` is irrelevant here (a pure predicate cannot abort); the leaf body handles propagation.
 */
export const isSettledBlocked = (ctx: ImplementCtx, taskId: TaskId): boolean =>
  ctx.tasks?.find((t) => t.id === taskId)?.status === 'blocked' && ctx.genEvalTurn !== undefined;
