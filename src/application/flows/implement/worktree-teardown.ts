import { Result } from '@src/domain/result.ts';
import type { BlockedTask, InProgressTask, Task } from '@src/domain/entity/task.ts';
import type { TaskId } from '@src/domain/value/id/task-id.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { AbortError } from '@src/domain/value/error/abort-error.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import type { NotFoundError } from '@src/domain/value/error/not-found-error.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';

import type { ElementResult } from '@src/application/chain/element.ts';
import type { OnTrace } from '@src/application/chain/trace.ts';
import {
  gitDeleteBranch,
  gitHasUncommittedChanges,
  gitUnstageAll,
  gitWorktreeRemove,
} from '@src/integration/io/git-operations.ts';
import { gitStashPush } from '@src/integration/io/git-stash.ts';
import { recordInterruptedWorkUseCase } from '@src/business/task/record-interrupted-work.ts';

import { type ReopenedCommits, reopenUnlandedCommits } from '@src/application/flows/implement/worktree-unlanded.ts';
import type { ImplementCtx } from '@src/application/flows/implement/ctx.ts';
import {
  isSettledBlocked,
  measureQuarantine,
  runQuarantineBlockedDiff,
} from '@src/application/flows/implement/leaves/quarantine-blocked-diff.ts';
import { popSavedWork, savedWorkIsStashed } from '@src/application/flows/implement/leaves/_shared/stash-entry.ts';
import { quarantineStashMessage } from '@src/domain/value/quarantine-stash-message.ts';
import type { BuildWaveBranchesDeps } from '@src/application/flows/implement/wave-branch.ts';
import { messageOf } from '@src/domain/value/error/error-message.ts';

/**
 * The worktree teardown, split out of `wave-branch.ts` as its own module (the same way
 * `worktree-fold.ts` is): deciding how a branch's task ended, quarantining a rejected diff,
 * stashing the work an interrupted attempt left behind, choosing whether the throwaway ref
 * survives, and removing the worktree is one self-contained concern that `wave-branch.ts`'s
 * `withWorktree` runs exactly once on every exit path.
 */

/** Everything the worktree teardown needs, closed over once per branch execution. */
export interface WorktreeTeardownArgs {
  readonly deps: BuildWaveBranchesDeps;
  readonly repoRoot: AbsolutePath;
  readonly worktreePath: AbsolutePath;
  readonly branchRef: string;
  readonly taskId: TaskId;
  readonly sprintId: SprintId;
  /** Attempts the task carried when the branch started — see {@link readPersistedOutcome}. */
  readonly attemptsAtStart: number;
  /** The worktree was left by an earlier launch, so it held work before this branch opened an attempt. */
  readonly adopted: boolean;
  readonly progressFile: AbsolutePath;
  readonly onTrace: OnTrace | undefined;
}

/**
 * How the branch's task ended, as far as the teardown can tell.
 *
 *  - `known`: `blocked` is the task's copy when it ended `blocked`; `quarantine` says whether that
 *    block may have left a rejected AI diff in the worktree; `interrupted` is the task's
 *    copy when the branch was cut short, so the worktree and its ref may hold the only copy of its work.
 *  - `unknown`: no settled ctx reached the teardown AND the persisted task could not be read.
 */
type TaskOutcome = KnownOutcome | { readonly kind: 'unknown'; readonly error: DomainError };

interface KnownOutcome {
  readonly kind: 'known';
  readonly blocked: BlockedTask | undefined;
  readonly quarantine: boolean;
  readonly interrupted: InProgressTask | undefined;
}

/** `taskId`'s copy off a ctx, if it's there AND ended `blocked`. */
const findBlockedTask = (ctx: ImplementCtx, taskId: TaskId): BlockedTask | undefined => {
  const task = ctx.tasks?.find((t) => t.id === taskId);
  return task?.status === 'blocked' ? task : undefined;
};

/**
 * A settled ctx is authoritative — the same `isSettledBlocked` gate the serial path's guard uses. A
 * subchain that settled already disposed of its work: committed, stashed for a granted retry, or
 * blocked with a turn on record, which this `quarantine` covers. An adopted worktree held the earlier
 * launch's work before any turn, so a block there is quarantined either way.
 */
const outcomeFromCtx = (args: WorktreeTeardownArgs, ctx: ImplementCtx): TaskOutcome => {
  const blocked = findBlockedTask(ctx, args.taskId);
  return {
    kind: 'known',
    blocked,
    quarantine: blocked !== undefined && (args.adopted || isSettledBlocked(ctx, args.taskId)),
    interrupted: undefined,
  };
};

/**
 * Read the persisted task. A THROW out of the adapter counts as a failed read, so it lands on the
 * same fail-safe path instead of replacing the branch's own result (an in-flight `AbortError`
 * included) with a raw error and skipping the rest of the teardown. `AbortError` itself is exempt.
 */
const findPersistedTask = async (args: WorktreeTeardownArgs): Promise<Result<Task, NotFoundError | StorageError>> => {
  try {
    return await args.deps.implement.taskRepo.findById(args.sprintId, args.taskId);
  } catch (error) {
    if (error instanceof AbortError) throw error;
    const detail = messageOf(error);
    return Result.error(new StorageError({ subCode: 'io', message: `task lookup threw: ${detail}`, cause: error }));
  }
};

/**
 * Whether the worktree holds what a generator wrote after a restore failed: walks back over the
 * attempts that ran in it, up to the last one whose work was committed or set aside when it settled.
 */
const generatorRanWithoutEarlierWork = (args: WorktreeTeardownArgs, task: Task): boolean => {
  const ranHere = task.attempts.slice(Math.max(0, args.attemptsAtStart - (args.adopted ? 1 : 0)));
  for (const [back, attempt] of ranHere.reverse().entries()) {
    if (back > 0 && attempt.status !== 'running' && attempt.status !== 'aborted') return false;
    if (attempt.priorWork?.kind === 'not-restored') return true;
  }
  return false;
};

/**
 * The branch ended before `restore-blocked-diff` got to the work the task points at, so no generator
 * ran either. Whatever setup or verify left in the worktree must not take that pointer's place.
 */
const earlierWorkStillStashed = async (args: WorktreeTeardownArgs, task: Task): Promise<boolean> => {
  const pointer = task.quarantinedDiff;
  if (pointer === undefined || pointer.nextAttempt === 'fresh') return false;
  if (generatorRanWithoutEarlierWork(args, task)) return false;
  const stashed = await savedWorkIsStashed(args.deps.implement.gitRunner, args.worktreePath, pointer);
  return stashed.ok && stashed.value;
};

/**
 * The outcome when no settled ctx reached the teardown. The real subchain is `sequential` / `loop`
 * all the way down, and `settle-attempt` persists `blocked` BEFORE append-learnings,
 * progress-journal and the uninstall leaves run — an abort landing in any of them makes the
 * subchain return `Result.error` with no ctx at all. The persisted task is then the truth.
 *
 * `quarantine` is `isSettledBlocked`'s zero-turn gate at the granularity the disk records: only a
 * block this branch reached AFTER opening an attempt can hold AI work. The dependency gate and
 * resume recovery block without opening one, so their worktree holds setup-script output at most.
 * A block inside an opened attempt IS quarantined even when zero turns ran (the persisted task
 * can't tell), which is the safe side: that gate protects operator WIP in the serial path's shared
 * tree, a fresh worktree carries none, and whatever the worktree holds past setup is the attempt's
 * own — the worst case is a spurious stash, never lost work.
 *
 * A task still `in_progress` was cut short: a cancel, a usage limit, a commit git could not make.
 * `interrupted` is set when an attempt ran here (or an earlier launch's worktree was adopted), so what
 * it wrote, or `restore-blocked-diff` popped for it, is only in this worktree and on its ref. A
 * commit is no exception: nothing folded it onto the sprint branch.
 */
const readPersistedOutcome = async (args: WorktreeTeardownArgs): Promise<TaskOutcome> => {
  const found = await findPersistedTask(args);
  if (!found.ok) return { kind: 'unknown', error: found.error };
  const task = found.value;
  const opened = task.attempts.slice(args.attemptsAtStart);
  if (task.status === 'blocked') {
    return { kind: 'known', blocked: task, quarantine: args.adopted || opened.length > 0, interrupted: undefined };
  }
  const mayHoldWork = args.adopted || opened.length > 0;
  const interrupted = task.status === 'in_progress' && mayHoldWork ? task : undefined;
  return { kind: 'known', blocked: undefined, quarantine: false, interrupted };
};

/**
 * Prefer the body's own returned ctx when the branch completed; fall back to the side-channel ctx
 * (captured before the fold step ran) when the overall result is an error or a throw; fall back to
 * the persisted task when neither exists.
 */
const resolveOutcome = async (
  args: WorktreeTeardownArgs,
  result: ElementResult<ImplementCtx> | undefined,
  settledCtx: ImplementCtx | undefined
): Promise<TaskOutcome> => {
  const ctx = result?.ok === true ? result.value.ctx : settledCtx;
  return ctx !== undefined ? outcomeFromCtx(args, ctx) : readPersistedOutcome(args);
};

/** `true` unless the worktree is verifiably clean — a failed status check counts as "may hold work". */
const worktreeMayHoldWork = async (args: WorktreeTeardownArgs): Promise<boolean> => {
  const dirty = await gitHasUncommittedChanges(args.deps.implement.gitRunner, args.worktreePath);
  return !dirty.ok || dirty.value;
};

/**
 * The fail-safe exit whenever the teardown can't tell that removing the worktree destroys nothing:
 * leave the worktree AND its ref on disk rather than guess. `reason` names what it couldn't tell and
 * `next` what the operator can do about it.
 *
 *  - An `unknown` outcome over a worktree that may hold work. Removing it could destroy a rejected
 *    diff. Stashing it blind has no blocked task to record the pointer on, and `restore-blocked-diff`
 *    could then pop that stash into the next attempt of a task that may never have blocked.
 *  - Work that could not be stashed, whether a blocked task's or an interrupted attempt's.
 *
 * Leaving it destroys nothing: `resolveStrandedWorktree` adopts it on the next launch when the attempt
 * was interrupted, and blocks the task with the way out otherwise.
 */
const keepWorktree = (args: WorktreeTeardownArgs, error: DomainError, reason: string, next: string): void => {
  args.deps.implement.logger.warn(`worktree kept — ${reason}`, {
    taskId: String(args.taskId),
    worktreePath: String(args.worktreePath),
    branchRef: args.branchRef,
    error: error.message,
    hint: next,
  });
  args.onTrace?.({ elementName: `worktree-cleanup-${String(args.taskId)}`, status: 'failed', durationMs: 0, error });
};

const inspectThenRemove = (args: WorktreeTeardownArgs): string => {
  const path = String(args.worktreePath);
  return `inspect the uncommitted changes in '${path}', then run \`git worktree remove --force ${path}\` before relaunching this task`;
};

/**
 * Stash the blocked task's rejected diff under the deterministic message BEFORE the worktree is
 * destroyed. Run with `cwd` = the WORKTREE (that's where the uncommitted diff physically sits) —
 * worktrees share `.git` with the main repo, so the resulting stash survives
 * `git worktree remove --force` (verified with a throwaway repo: create a worktree, dirty it,
 * `git stash push` from inside it, `git worktree remove --force`, then `git stash list` /
 * `git stash pop` from the main repo — the entry and its content both survive). Best-effort: a
 * failure is logged at `warn` and never fails the branch — see `runQuarantineBlockedDiff`. Pure
 * local git work with no signal-aware waiting of its own, so it runs on an abort too.
 *
 * Returns the task copy carrying the recovery pointer when a capture actually happened. `undefined`
 * covers both "nothing to stash" and "could not stash" — the caller probes the worktree to tell.
 */
const quarantineDiff = async (args: WorktreeTeardownArgs, task: BlockedTask): Promise<BlockedTask | undefined> => {
  const { deps, taskId } = args;
  const start = performance.now();
  const outcome = await runQuarantineBlockedDiff(
    {
      gitRunner: deps.implement.gitRunner,
      taskRepo: deps.implement.taskRepo,
      appendFile: deps.implement.appendFile,
      journalMutex: deps.implement.journalMutex,
      logger: deps.implement.logger,
    },
    { cwd: args.worktreePath, progressFile: args.progressFile },
    { task, sprintId: args.sprintId },
    taskId
  );
  args.onTrace?.({
    elementName: `quarantine-blocked-diff-${String(taskId)}`,
    status: 'completed',
    durationMs: performance.now() - start,
  });
  return outcome.ok ? outcome.value : undefined;
};

/**
 * Save what an interrupted attempt left before its worktree is removed: finished work
 * git could not commit or a usage limit cut off before the review, a half-written change, a diff
 * `restore-blocked-diff` popped (the pop dropped the stash's copy). They can't be told apart in the
 * tree, so they are stashed together and the next attempt continues from all of it.
 *
 * Runs against the WORKTREE (where the work sits; the stash itself is shared with the main repo) and
 * pushes under the task's quarantine key, which is the one `restore-blocked-diff` looks up — after
 * pre-task-verify, so the unfinished work never counts as the baseline. An older entry under the same
 * key is no reason to skip: the pointer names this one. A no-op on a clean tree.
 *
 * No launch would find an entry the task doesn't point at, so a failed pointer write puts the work
 * back. That and a failed push return the error; the caller then keeps the worktree instead of
 * removing unsaved work. Otherwise says whether the task now points at a new entry.
 */
const stashInterruptedWork = async (
  args: WorktreeTeardownArgs,
  task: InProgressTask,
  reopened: ReopenedCommits | undefined
): Promise<Result<boolean, DomainError>> => {
  const { gitRunner, logger, taskRepo } = args.deps.implement;
  const stashMessage = quarantineStashMessage(args.sprintId, args.taskId);
  const pushed = await gitStashPush(gitRunner, args.worktreePath, stashMessage);
  if (!pushed.ok) {
    await reopened?.undo();
    return Result.error(pushed.error);
  }
  if (!pushed.value.stashed) return Result.ok(false);
  const measured = await measureQuarantine(gitRunner, args.worktreePath, stashMessage, logger);
  const recorded = await recordInterruptedWorkUseCase({
    task,
    sprintId: args.sprintId,
    stashMessage,
    ...measured,
    taskRepo,
    logger,
  });
  const context = { taskId: String(args.taskId), stashMessage };
  if (recorded.ok) {
    logger.warn('unfinished work saved to git stash — the next launch continues from it', context);
    return Result.ok(true);
  }
  const { entry } = measured;
  const back = await popSavedWork(gitRunner, args.worktreePath, {
    stashMessage,
    ...(entry !== undefined ? { entry } : {}),
  });
  if (!back.ok || !back.value.popped) {
    const hint = `run \`git stash list\` to find it, then \`git stash apply\` it by hand`;
    logger.error('unfinished work is in git stash, but nothing points at it', { ...context, hint });
  }
  await reopened?.undo();
  // The stash was pushed from the fork point, so its index would show the task's commits as reverted.
  await gitUnstageAll(gitRunner, args.worktreePath);
  return Result.error(recorded.error);
};

/**
 * The task's commits the sprint branch lacks, reopened so the stash entry holds them too. Not for a
 * fold conflict: that task's work is finished, and its block reason sends the operator to the ref.
 */
const reopenCommits = async (
  args: WorktreeTeardownArgs,
  blocked: BlockedTask | undefined,
  interrupted: InProgressTask | undefined
): Promise<Result<ReopenedCommits | undefined, StorageError>> => {
  if (interrupted === undefined && blocked?.blockCause === 'fold-conflict') return Result.ok(undefined);
  const { gitRunner, logger } = args.deps.implement;
  return reopenUnlandedCommits(gitRunner, { ...args, taskId: String(args.taskId) }, logger);
};

interface SavedWork {
  /** The blocked task with its recovery pointer, when a capture happened. */
  readonly quarantined: BlockedTask | undefined;
  /** The stash entry the task points at also holds the commits on the ref, so the ref can go. */
  readonly commitsAreStashed: boolean;
}

const NOTHING_SAVED: SavedWork = { quarantined: undefined, commitsAreStashed: false };

const saveBlocked = async (
  args: WorktreeTeardownArgs,
  blocked: BlockedTask,
  reopened: ReopenedCommits | undefined
): Promise<SavedWork | undefined> => {
  const quarantined = await quarantineDiff(args, blocked);
  if (quarantined === undefined && (await worktreeMayHoldWork(args))) {
    await reopened?.undo();
    const error = new StorageError({ subCode: 'io', message: 'git stash did not take the uncommitted changes' });
    keepWorktree(args, error, "could not save the blocked task's changes to git stash", inspectThenRemove(args));
    return undefined;
  }
  return { quarantined, commitsAreStashed: reopened !== undefined && quarantined !== undefined };
};

const relaunchToContinue = (args: WorktreeTeardownArgs): string =>
  `relaunch the sprint to continue from the changes in '${String(args.worktreePath)}'`;

const saveInterrupted = async (
  args: WorktreeTeardownArgs,
  interrupted: InProgressTask,
  reopened: ReopenedCommits | undefined
): Promise<SavedWork | undefined> => {
  const saved = await stashInterruptedWork(args, interrupted, reopened);
  if (!saved.ok) {
    const reason = "could not save the interrupted attempt's work for the next launch";
    keepWorktree(args, saved.error, reason, relaunchToContinue(args));
    return undefined;
  }
  return { quarantined: undefined, commitsAreStashed: reopened !== undefined && saved.value };
};

/**
 * An adopted worktree that never got to its restore holds setup or verify output. It goes to the stash
 * under a message nothing restores, because telling it from an earlier launch's work isn't certain.
 */
const setLeftoversAside = async (args: WorktreeTeardownArgs, next: string): Promise<SavedWork | undefined> => {
  if (!args.adopted) return NOTHING_SAVED;
  const { gitRunner, logger } = args.deps.implement;
  const stashMessage = `ralphctl/${String(args.sprintId)}/${String(args.taskId)}/worktree-leftovers`;
  const pushed = await gitStashPush(gitRunner, args.worktreePath, stashMessage);
  if (!pushed.ok) {
    keepWorktree(args, pushed.error, 'could not move its leftover files to git stash', next);
    return undefined;
  }
  if (pushed.value.stashed) {
    logger.warn('leftover files moved to git stash — the task still points at its earlier work', {
      taskId: String(args.taskId),
      stashMessage,
    });
  }
  return NOTHING_SAVED;
};

/** Put everything the sprint branch lacks of this task in the stash. `undefined` when that failed and the worktree was kept instead. */
const saveWork = async (
  args: WorktreeTeardownArgs,
  { blocked, quarantine, interrupted }: KnownOutcome
): Promise<SavedWork | undefined> => {
  const task = blocked ?? interrupted;
  if (task === undefined) return NOTHING_SAVED;
  const next = interrupted !== undefined ? relaunchToContinue(args) : inspectThenRemove(args);
  if (await earlierWorkStillStashed(args, task)) return setLeftoversAside(args, next);
  const reopen = await reopenCommits(args, blocked, interrupted);
  if (!reopen.ok) {
    keepWorktree(args, reopen.error, "could not save the task's commits with its changes", next);
    return undefined;
  }
  const reopened = reopen.value;
  if (blocked !== undefined && (quarantine || reopened !== undefined)) return saveBlocked(args, blocked, reopened);
  if (interrupted !== undefined) return saveInterrupted(args, interrupted, reopened);
  return NOTHING_SAVED;
};

/**
 * The worktree teardown — quarantine-if-blocked, stash what an interrupted attempt left, then
 * cleanup. Runs EXACTLY ONCE on EVERY exit path of a branch: a settled result, a non-fatal
 * failure, an abort, and a throw out of the body. The once-ness is structural, not incidental — see
 * the call sites in `wave-branch.ts`'s `withWorktree`.
 *
 * `result` is the branch's own outcome, or `undefined` when the body THREW. It is a PARAMETER
 * rather than a definite-assignment `let` read from an enclosing `finally` for exactly that case:
 * the chain primitives re-throw every non-DomainError verbatim (`leaf.ts`) and `buildSubchain` is
 * constructed inside the body, so the throw path is reachable from any projection bug — and
 * dereferencing an unassigned `result` there would replace the original error with a `TypeError`
 * AND skip the cleanup, leaving the worktree dir + its ref on disk so every later launch of that
 * task fails in `git worktree add`.
 *
 * `result` itself is never touched here, so an in-flight `AbortError` keeps propagating verbatim
 * once this returns. Returns the quarantined task copy when a capture actually happened, for
 * {@link foldQuarantinePointer} to fold back into a successful result.
 */
export const teardownWorktree = async (
  args: WorktreeTeardownArgs,
  result: ElementResult<ImplementCtx> | undefined,
  settledCtx: ImplementCtx | undefined
): Promise<BlockedTask | undefined> => {
  const outcome = await resolveOutcome(args, result, settledCtx);
  if (outcome.kind === 'unknown' && (await worktreeMayHoldWork(args))) {
    keepWorktree(
      args,
      outcome.error,
      'could not read the task to tell whether it ended blocked',
      inspectThenRemove(args)
    );
    return undefined;
  }
  const blocked = outcome.kind === 'known' ? outcome.blocked : undefined;
  const saved = outcome.kind === 'known' ? await saveWork(args, outcome) : NOTHING_SAVED;
  if (saved === undefined) return undefined;
  // Cleanup runs on every other path — success, non-fatal failure, abort, or throw. The worktree's
  // commits are already folded by the body's fold step (or this ref is the only place they live, if
  // the fold itself is what blocked the task, or never ran to completion at all) and anything
  // uncommitted is in the stash, so a forced remove only drops scratch state — and the ref outlives
  // it whenever `keepBranchRefReason` says so, unless the stash entry the task points at holds its commits.
  await cleanupWorktree(args, saved.commitsAreStashed ? undefined : keepBranchRefReason(blocked !== undefined, result));
  return saved.quarantined;
};

/**
 * Fold the updated `blockedReason` (the recovery pointer, on a real capture — `runQuarantineBlocked-
 * Diff` never errors, see its docstring) back into the returned ctx so the wave merge / epilogue save
 * persists the SAME pointer `recordQuarantineUseCase` already wrote to disk — otherwise the
 * epilogue's later `tasks.json` write would clobber it. Only meaningful on a successful result: an
 * errored / aborted / thrown one has no ctx slot to fold into, and `recordQuarantineUseCase` already
 * persisted the pointer straight to `taskRepo` regardless. On THAT path (the branch's overall result
 * errors or aborts after the pointer already landed on disk), `mergeImplementWave` contributes
 * nothing for this branch, so the epilogue's `adopt-persisted-blocks` leaf is what re-reads the
 * persisted block AND its pointer before `saveTasksLeaf` runs — neither is simply dropped anymore.
 */
export const foldQuarantinePointer = (
  result: ElementResult<ImplementCtx>,
  quarantined: BlockedTask | undefined
): ElementResult<ImplementCtx> => {
  if (!result.ok || quarantined === undefined) return result;
  const tasks = (result.value.ctx.tasks ?? []).map((t) => (t.id === quarantined.id ? quarantined : t));
  return Result.ok({ ctx: { ...result.value.ctx, tasks }, trace: result.value.trace });
};

/**
 * Why cleanup must KEEP the throwaway worktree ref instead of deleting it — `undefined` when it
 * is free to drop it.
 *
 *  - `task-blocked`: a fold-conflict block re-projects an already-`done` task back to `blocked`
 *    AFTER its commits landed on THIS ref, so deleting it would leave verified, committed work
 *    reachable only via reflog until GC (the `blockedReason` literally names this ref). An
 *    own-failure block (setup script / attempt-loop self-block) may have nothing of value on the
 *    ref, but keeping it uniformly is cheap.
 *  - `fold-incomplete`: the branch never completed its fold — it errored (an abort: `foldStep`
 *    returns `abortedStep` BEFORE folding, so a task that already settled `done` still has its
 *    verified commits on this ref and nowhere else) or it threw. That `done` never reached disk
 *    (`holdOwnDoneWrite`, `wave-branch.ts`), so the task relaunches; keeping the ref is what lets
 *    that launch rescue the commits instead of paying a second full generator/evaluator spend.
 */
type KeepBranchRefReason = 'task-blocked' | 'fold-incomplete';

const keepBranchRefReason = (
  taskEndedBlocked: boolean,
  result: ElementResult<ImplementCtx> | undefined
): KeepBranchRefReason | undefined => {
  if (taskEndedBlocked) return 'task-blocked';
  return result === undefined || !result.ok ? 'fold-incomplete' : undefined;
};

const cleanupWorktree = async (args: WorktreeTeardownArgs, keep: KeepBranchRefReason | undefined): Promise<void> => {
  const { deps, repoRoot, worktreePath, branchRef, taskId, onTrace } = args;
  const { gitRunner, logger } = deps.implement;
  const name = `worktree-cleanup-${String(taskId)}`;
  const start = performance.now();
  const removed = await gitWorktreeRemove(gitRunner, repoRoot, worktreePath);
  const durationMs = performance.now() - start;
  if (!removed.ok) {
    // Best-effort: a left-over worktree is scratch (commits already folded). Surface as a warn so
    // the operator can prune it manually, but never fail the branch over teardown.
    logger.warn('worktree cleanup failed', {
      taskId: String(taskId),
      worktreePath: String(worktreePath),
      error: removed.error.message,
    });
    onTrace?.({ elementName: name, status: 'failed', durationMs, error: removed.error });
    return;
  }
  if (keep !== undefined) {
    // The kept ref outlives the next launch only if it holds commits the sprint branch lacks:
    // `setupWorktree` (via `settleStaleWorktreeRefs`) then moves it under `ralphctl-rescue/` and
    // journals the pointer; a ref whose commits already landed is deleted there.
    logger.warn('worktree branch kept', { taskId: String(taskId), branchRef, reason: keep });
    onTrace?.({ elementName: name, status: 'completed', durationMs });
    return;
  }
  // `worktree remove` leaves the throwaway worktree branch ref behind; drop it so a relaunch
  // can recreate the worktree with `add -b <same-ref>`. Best-effort — a surviving ref is harmless
  // scratch (the commit is already folded), so a delete failure is logged, never fatal.
  const branchDeleted = await gitDeleteBranch(gitRunner, repoRoot, branchRef);
  if (!branchDeleted.ok) {
    logger.warn('worktree branch cleanup failed', {
      taskId: String(taskId),
      branchRef,
      error: branchDeleted.error.message,
    });
  }
  onTrace?.({ elementName: name, status: 'completed', durationMs });
};
