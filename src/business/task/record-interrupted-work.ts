import type { Result } from '@src/domain/result.ts';
import type { Logger } from '@src/business/observability/logger.ts';
import type { InProgressTask } from '@src/domain/entity/task.ts';
import type { UpdateTask } from '@src/domain/repository/task/update-task.ts';
import type { DiffStat } from '@src/domain/value/diff-stat.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import type { NotFoundError } from '@src/domain/value/error/not-found-error.ts';
import type { StorageError } from '@src/domain/value/error/storage-error.ts';

/**
 * Point a task whose attempt was cut short at the work that was saved to the git stash for it.
 *
 * The new pointer replaces any earlier one, decision included: "start fresh" was an answer about an
 * older diff, and carrying it over would leave the work just saved unused on the next launch. The
 * older entry stays declined, because nothing points at it any more.
 */
export interface RecordInterruptedWorkProps {
  readonly task: InProgressTask;
  readonly sprintId: SprintId;
  readonly stashMessage: string;
  /** Size of the entry just pushed, when it could be measured. */
  readonly stat?: DiffStat;
  /** Entries now under the message, when they could be counted. */
  readonly entries?: number;
  /** Commit id of the entry just pushed, when it could be read. */
  readonly entry?: string;
  readonly taskRepo: UpdateTask;
  readonly logger: Logger;
}

export const recordInterruptedWorkUseCase = async (
  props: RecordInterruptedWorkProps
): Promise<Result<void, NotFoundError | StorageError>> => {
  const { task, stashMessage, stat, entries, entry } = props;
  const persisted = await props.taskRepo.update(props.sprintId, {
    ...task,
    quarantinedDiff: {
      stashMessage,
      ...(entry !== undefined ? { entry } : {}),
      ...(stat !== undefined ? { stat } : {}),
      ...(entries !== undefined ? { entries } : {}),
    },
  });
  if (!persisted.ok) {
    props.logger.named('task.record-interrupted-work').warn('could not record where the unfinished work was saved', {
      taskId: String(task.id),
      stashMessage,
      error: persisted.error.message,
    });
  }
  return persisted;
};
