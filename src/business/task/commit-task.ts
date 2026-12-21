import { Result } from '@src/domain/result.ts';
import type { Logger } from '@src/business/observability/logger.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import type { UpdateTask } from '@src/domain/repository/task/update-task.ts';
import type { InProgressTask } from '@src/domain/entity/task.ts';
import { recordRunningAttemptCommit, recordRunningAttemptCommitRejection } from '@src/domain/entity/task-attempts.ts';
import { boundVerifyExcerpt, VERIFY_WARNING_EXCERPT_LIMIT } from '@src/business/task/bound-verify-excerpt.ts';
import { type AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { CommitSha } from '@src/domain/value/commit-sha.ts';
import type { InvalidStateError } from '@src/domain/value/error/invalid-state-error.ts';
import type { NotFoundError } from '@src/domain/value/error/not-found-error.ts';
import type { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { ValidationError } from '@src/domain/value/error/validation-error.ts';

/**
 * Commit every change the gen-eval inner loop produced for the current task. Policy:
 *
 *   - Clean tree → `{ task, sha: undefined }` (no error — the AI may have only written
 *     .gitignored files or produced no diffs at all).
 *   - Dirty tree, commit succeeds → parse SHA, record on attempt, persist task, log info.
 *   - Dirty tree, a commit hook refuses the commit → record its output on the attempt, persist, and
 *     return it as `rejection`. The caller must fail the attempt: the work is NOT committed, so the
 *     task may never settle `done` on it. The hook is never bypassed.
 *   - Dirty tree, commit fails any other way (git or storage error, a hook that times out)
 *     → FAIL the chain (`Result.error(StorageError)`). No retry can repair it, so the task stays
 *     `in_progress` and the operator decides.
 *
 * The `gitCommit` dep is a function-shape adapter: integration wires git operations behind it.
 */
/**
 * Outcome of the `gitCommit` adapter. Discriminated on `committed` so the SHA is only reachable
 * on the success arm — the compiler forces adapters to supply `headSha` whenever they report a
 * commit, and the use case reads it without a non-null assertion.
 */
export type CommitResult =
  | { readonly committed: true; readonly headSha: string }
  /** `rejection` holds a commit hook's output; absent when there was nothing to commit. */
  | { readonly committed: false; readonly rejection?: string };

export interface CommitTaskProps {
  readonly task: InProgressTask;
  readonly sprintId: SprintId;
  readonly message: string;
  readonly cwd: AbsolutePath;
  readonly gitCommit: (cwd: AbsolutePath, message: string) => Promise<Result<CommitResult, StorageError>>;
  readonly taskRepo: UpdateTask;
  readonly logger: Logger;
}

export interface CommitTaskOutput {
  readonly task: InProgressTask;
  readonly sha?: string;
  /** What the commit hook printed when it refused the commit, bounded. */
  readonly rejection?: string;
}

type CommitTaskError = InvalidStateError | NotFoundError | StorageError | ValidationError;

const recordRejection = async (
  props: CommitTaskProps,
  output: string,
  log: Logger
): Promise<Result<CommitTaskOutput, CommitTaskError>> => {
  const rejection = boundVerifyExcerpt(output, VERIFY_WARNING_EXCERPT_LIMIT, '');
  log.warn('commit hook rejected the commit', { taskId: props.task.id, output: rejection });
  const recorded = recordRunningAttemptCommitRejection(props.task, { output: rejection });
  if (!recorded.ok) return Result.error(recorded.error);
  const persisted = await props.taskRepo.update(props.sprintId, recorded.value);
  if (!persisted.ok) {
    log.error('persist failed', { taskId: props.task.id, error: persisted.error.message });
    return Result.error(persisted.error);
  }
  return Result.ok({ task: recorded.value, rejection });
};

export const commitTaskUseCase = async (props: CommitTaskProps): Promise<Result<CommitTaskOutput, CommitTaskError>> => {
  const log = props.logger.named('task.commit');
  log.debug('attempting commit', { taskId: props.task.id, cwd: props.cwd });

  const result = await props.gitCommit(props.cwd, props.message);
  if (!result.ok) {
    log.error('git commit failed — halting chain', { taskId: props.task.id, error: result.error.message });
    return Result.error(result.error);
  }
  if (!result.value.committed) {
    if (result.value.rejection !== undefined) return recordRejection(props, result.value.rejection, log);
    log.debug('clean tree, nothing to commit', { taskId: props.task.id });
    return Result.ok({ task: props.task });
  }

  // `committed` narrowed to `true` above → `headSha` is a guaranteed string, no assertion needed.
  const sha = result.value.headSha;
  const parsedSha = CommitSha.parse(sha);
  if (!parsedSha.ok) {
    log.error('git returned invalid sha', { taskId: props.task.id, sha, error: parsedSha.error.message });
    return Result.error(parsedSha.error);
  }

  const recorded = recordRunningAttemptCommit(props.task, parsedSha.value);
  if (!recorded.ok) {
    log.error('cannot record commit on attempt', { taskId: props.task.id, error: recorded.error.message });
    return Result.error(recorded.error);
  }

  const persisted = await props.taskRepo.update(props.sprintId, recorded.value);
  if (!persisted.ok) {
    log.error('persist failed', { taskId: recorded.value.id, error: persisted.error.message });
    return Result.error(persisted.error);
  }

  log.info(`committed ${sha.slice(0, 8)}`, { taskId: props.task.id, sha });
  return Result.ok({ task: recorded.value, sha });
};
