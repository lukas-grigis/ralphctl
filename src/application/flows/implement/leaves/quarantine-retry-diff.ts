import { Result } from '@src/domain/result.ts';
import type { Logger } from '@src/business/observability/logger.ts';
import type { TaskId } from '@src/domain/value/id/task-id.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import type { InProgressTask, Task } from '@src/domain/entity/task.ts';
import { budgetedAttemptCount } from '@src/domain/entity/task-attempts.ts';
import { restoredWorkContext, withQuarantinedDiff } from '@src/domain/entity/task-prior-work.ts';
import { quarantineStashMessage } from '@src/domain/value/quarantine-stash-message.ts';
import type { UpdateTask } from '@src/domain/repository/task/update-task.ts';
import { recordInterruptedWorkUseCase } from '@src/business/task/record-interrupted-work.ts';
import type { Element } from '@src/application/chain/element.ts';
import { leaf } from '@src/application/chain/build/leaf.ts';
import type { WriteFile } from '@src/business/io/write-file.ts';
import { gitStashPatch, gitStashPush } from '@src/integration/io/git-stash.ts';
import { gitUnstageAll } from '@src/integration/io/git-operations.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';
import {
  REJECTED_DIFF_PATCH_MAX_BYTES,
  rejectedDiffPatchPath,
} from '@src/application/flows/implement/leaves/verify-log.ts';
import {
  type ReproductionArtifact,
  reproductionTestTampered,
} from '@src/application/flows/implement/leaves/reproduce.ts';
import { measureQuarantine } from '@src/application/flows/implement/leaves/quarantine-blocked-diff.ts';
import { withReproductionTestExcluded } from '@src/application/flows/implement/leaves/pre-task-verify-internals/verify-execution.ts';
import type { ImplementCtx } from '@src/application/flows/implement/ctx.ts';

/**
 * Quarantine the uncommitted diff of an attempt that earned a RETRY without a commit. Either a commit
 * hook refused the finished work, its
 * generator process died mid-turn ({@link isGeneratorCrash}: unreviewed half-work, whatever verify
 * said), or post-task-verify went red — the composed case where finalize-gen-eval granted `shouldFailAttempt`
 * (escalate / nudge / malformed same-model retry) AND a later red post-verify stamped
 * `lastBlockReason` on the same attempt.
 *
 * Settle's precedence lets the retry win (remedies before surrender), and the commit guard —
 * keyed on the block reason — has already skipped committing the red work. Without this leaf the
 * rejected diff would stay in the tree and the RETRIED attempt's own pre-task-verify would go red
 * on it, hard-blocking the very retry the policy just granted. Stashing the diff lets the next
 * attempt start from the last good commit; the evaluator critique and the `verify-failed`
 * AttemptWarning carry the learnings forward, and a copy of the set-aside diff is saved as a
 * patch under {@link rejectedDiffPatchPath} that the retry's `<retry_feedback>` offers as an
 * optional, unverified lead — never auto-applied. The stash entry itself stays recoverable via
 * `git stash list`.
 *
 * The harness's own reproduction test stays in the tree: it is what the retry has to turn green, not
 * part of what was rejected. If the attempt rewrote it, the rewrite is set aside with the rest and the
 * reproduction leaves ctx, so the retry's reviewer isn't told of an edit the retry never made.
 *
 * Work restored from an earlier launch is the exception: it can hold commits the sprint branch lacks,
 * reopened when their worktree was removed. It goes back to the stash under the task's own pointer,
 * test included, and the next attempt's restore puts all of it back.
 *
 * Guarded at the call site by {@link setsAsideRetryDiff}, and placed BEFORE settle-attempt because
 * settle's output projection clears the flags it reads. On the
 * ordinary retry path (green verify → work committed) the tree is already clean and
 * `gitStashPush` no-ops, so a broad guard costs nothing. Best-effort like the blocked-diff
 * quarantine: the retry is already granted, so a failed stash logs and proceeds — the retried
 * attempt's pre-verify will then surface the still-red tree explicitly rather than silently.
 */
export interface QuarantineRetryDiffLeafDeps {
  readonly gitRunner: GitRunner;
  readonly logger: Logger;
  readonly writeFile: WriteFile;
  readonly taskRepo: UpdateTask;
}

export interface QuarantineRetryDiffLeafOpts {
  /** The tree the just-failed attempt ran (and dirtied) against. */
  readonly cwd: AbsolutePath;
  readonly sprintDir: AbsolutePath;
}

interface RetryQuarantineInput {
  readonly sprintId: SprintId;
  /** 1-based number of the running attempt being settled — disambiguates stash entries. */
  readonly attemptN: number;
  /** Names the patch file, the same way the retry's reader does. */
  readonly task: Pick<Task, 'id' | 'retiredAttempts'>;
  readonly reproduction: ReproductionArtifact | undefined;
  /** The task, when its tree holds work an earlier launch left; see {@link returnRestoredWork}. */
  readonly restoredInto: InProgressTask | undefined;
}

interface RetryQuarantineOutput {
  /** Clear `ctx.reproductionArtifact` — the validated test is no longer in the tree. */
  readonly dropReproduction: boolean;
  /** The task pointing at the restored work again. */
  readonly task?: InProgressTask;
}

/**
 * Deterministic stash message for one rejected retry diff. Includes the attempt number so
 * successive red retries of the same task produce distinguishable `git stash list` entries.
 */
export const retryStashMessage = (sprintId: SprintId, taskId: TaskId, attemptN: number): string =>
  `ralphctl/${String(sprintId)}/${String(taskId)}/attempt-${String(attemptN)}-rejected-diff`;

/**
 * Best-effort copy of the just-stashed diff to the patch file the retry prompt names. Any
 * failure warns and skips the file; an oversize patch is skipped, not truncated, because a
 * truncated patch cannot apply.
 */
const saveRejectedDiffPatch = async (
  deps: QuarantineRetryDiffLeafDeps,
  opts: QuarantineRetryDiffLeafOpts,
  task: RetryQuarantineInput['task'],
  attemptN: number,
  message: string,
  log: Logger
): Promise<void> => {
  const ctx = { taskId: String(task.id), stashMessage: message };
  const shown = await gitStashPatch(deps.gitRunner, opts.cwd, message);
  if (!shown.ok) {
    log.warn('could not read the set-aside diff — no patch file for the retry', { ...ctx, error: shown.error.message });
    return;
  }
  if (shown.value === undefined || shown.value.patch.length === 0) return;
  const bytes = Buffer.byteLength(shown.value.patch, 'utf8');
  if (bytes > REJECTED_DIFF_PATCH_MAX_BYTES) {
    log.warn('set-aside diff too large — no patch file for the retry', { ...ctx, bytes });
    return;
  }
  const path = rejectedDiffPatchPath(opts.sprintDir, task, attemptN);
  if (!path.ok) {
    log.warn('could not resolve the patch path — no patch file for the retry', { ...ctx, error: path.error.message });
    return;
  }
  const wrote = await deps.writeFile(path.value, shown.value.patch);
  if (!wrote.ok) {
    log.warn('could not write the set-aside patch', { ...ctx, path: String(path.value), error: wrote.error.message });
    return;
  }
  if (shown.value.partial) {
    log.info('git rejected --include-untracked — the patch omits untracked files', {
      ...ctx,
      path: String(path.value),
    });
  }
};

/** Stash the tree as it is and save the patch. Returns whether anything was stashed. */
const setAside = async (
  deps: QuarantineRetryDiffLeafDeps,
  opts: QuarantineRetryDiffLeafOpts,
  input: RetryQuarantineInput,
  log: Logger
): Promise<boolean> => {
  const taskId = input.task.id;
  const message = retryStashMessage(input.sprintId, taskId, input.attemptN);
  const stashed = await gitStashPush(deps.gitRunner, opts.cwd, message);
  if (!stashed.ok) {
    log.warn('retry-diff stash failed — the retried attempt will see the red tree', {
      taskId: String(taskId),
      cwd: String(opts.cwd),
      error: stashed.error.message,
    });
    return false;
  }
  if (!stashed.value.stashed) return false;
  log.info('uncommitted work set aside before retry', { taskId: String(taskId), stashMessage: message });
  await saveRejectedDiffPatch(deps, opts, input.task, input.attemptN, message, log);
  return true;
};

/** Stash the whole tree under the task's own pointer, so the next attempt's restore brings it back. */
const returnRestoredWork = async (
  deps: QuarantineRetryDiffLeafDeps,
  opts: QuarantineRetryDiffLeafOpts,
  sprintId: SprintId,
  task: InProgressTask,
  log: Logger
): Promise<RetryQuarantineOutput> => {
  const stashMessage = quarantineStashMessage(sprintId, task.id);
  const context = { taskId: String(task.id), stashMessage };
  const stashed = await gitStashPush(deps.gitRunner, opts.cwd, stashMessage);
  if (!stashed.ok) {
    log.warn('could not stash the restored work — the retried attempt will find it in the tree', {
      ...context,
      error: stashed.error.message,
    });
    return { dropReproduction: false };
  }
  if (!stashed.value.stashed) return { dropReproduction: false };
  log.info('restored work set aside — the next attempt continues from it', context);
  const measured = await measureQuarantine(deps.gitRunner, opts.cwd, stashMessage, log);
  // A failed write is logged there; settle-attempt persists the same pointer off ctx right after.
  await recordInterruptedWorkUseCase({
    task,
    sprintId,
    stashMessage,
    ...measured,
    taskRepo: deps.taskRepo,
    logger: deps.logger,
  });
  const { stat, entries, entry } = measured;
  return { dropReproduction: false, task: withQuarantinedDiff(task, stashMessage, stat, entries, entry) };
};

const setAsideKeepingReproduction = async (
  deps: QuarantineRetryDiffLeafDeps,
  opts: QuarantineRetryDiffLeafOpts,
  input: RetryQuarantineInput,
  log: Logger
): Promise<RetryQuarantineOutput> => {
  const { reproduction, task } = input;
  if (reproduction === undefined) {
    await setAside(deps, opts, input, log);
    return { dropReproduction: false };
  }
  const intact = !(await reproductionTestTampered(opts.cwd, reproduction));
  if (intact) {
    // A refused commit leaves everything staged, and the one-path stash would record all of it.
    const unstaged = await gitUnstageAll(deps.gitRunner, opts.cwd);
    if (!unstaged.ok) {
      log.warn('could not unstage before setting the diff aside', {
        taskId: String(task.id),
        error: unstaged.error.message,
      });
    }
  }
  const stashed = await withReproductionTestExcluded(
    deps,
    opts.cwd,
    input.sprintId,
    task.id,
    intact ? reproduction.testPath : undefined,
    () => setAside(deps, opts, input, log)
  );
  if (!intact && !stashed) return { dropReproduction: false };
  const dropReproduction = await reproductionTestTampered(opts.cwd, reproduction);
  if (dropReproduction) {
    log.warn('reproduction test is no longer in the tree — the retry continues without the reproduction', {
      taskId: String(task.id),
      testPath: reproduction.testPath,
    });
  }
  return { dropReproduction };
};

/** The tree holds work an earlier launch left, which may be the only copy of commits the sprint branch lacks. */
export const holdsRestoredWork = (ctx: ImplementCtx): boolean =>
  ctx.currentTask !== undefined && restoredWorkContext(ctx.currentTask) !== undefined;

export const quarantineRetryDiffLeaf = (
  deps: QuarantineRetryDiffLeafDeps,
  opts: QuarantineRetryDiffLeafOpts,
  taskId: TaskId
): Element<ImplementCtx> =>
  leaf<ImplementCtx, RetryQuarantineInput, RetryQuarantineOutput>(`quarantine-retry-diff-${String(taskId)}`, {
    useCase: {
      execute: async (input): Promise<Result<RetryQuarantineOutput, DomainError>> => {
        const log = deps.logger.named('task.quarantine-retry-diff');
        return Result.ok(
          input.restoredInto !== undefined
            ? await returnRestoredWork(deps, opts, input.sprintId, input.restoredInto, log)
            : await setAsideKeepingReproduction(deps, opts, input, log)
        );
      },
    },
    input: (ctx): RetryQuarantineInput => ({
      sprintId: ctx.sprintId,
      attemptN: ctx.currentTask?.attempts.length ?? 0,
      task: ctx.currentTask ?? { id: taskId },
      reproduction: ctx.reproductionArtifact,
      restoredInto: ctx.currentTask?.status === 'in_progress' && holdsRestoredWork(ctx) ? ctx.currentTask : undefined,
    }),
    output: (ctx, out) => {
      if (out.dropReproduction) return { ...ctx, reproductionArtifact: undefined };
      const { task } = out;
      if (task === undefined) return ctx;
      return { ...ctx, currentTask: task, tasks: (ctx.tasks ?? []).map((t) => (t.id === task.id ? task : t)) };
    },
    label: 'Stash retry diff',
    internal: true,
  });

/**
 * The composed case — a granted retry (`lastShouldFailAttempt`) whose attempt ALSO carries a block
 * reason (a red post-task-verify or a commit hook's refusal; finalize never sets both itself). Pure; `AbortError` cannot arise here.
 */
export const isRedVerifyRetry = (ctx: ImplementCtx): boolean =>
  ctx.lastShouldFailAttempt === true && ctx.lastBlockReason !== undefined;

/** The generator's process died, so the tree holds edits that were cut off and never reviewed. */
export const isGeneratorCrash = (ctx: ImplementCtx): boolean =>
  ctx.lastExit?.kind === 'crashed' && ctx.lastExit.role === 'generator';

/**
 * Guard for the retry-diff quarantine. Without budget left no retry follows — settle blocks the task —
 * so the diff stays in the tree for the blocked-diff quarantine, which leaves a pointer to it.
 */
export const setsAsideRetryDiff =
  (maxAttempts: number) =>
  (ctx: ImplementCtx): boolean =>
    ctx.currentTask !== undefined &&
    budgetedAttemptCount(ctx.currentTask) < maxAttempts &&
    (isRedVerifyRetry(ctx) || (ctx.lastShouldFailAttempt === true && isGeneratorCrash(ctx)));
