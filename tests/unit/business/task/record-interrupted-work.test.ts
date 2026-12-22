import { describe, expect, it } from 'vitest';
import { Result } from '@src/domain/result.ts';
import type { Task } from '@src/domain/entity/task.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import { recordInterruptedWorkUseCase } from '@src/business/task/record-interrupted-work.ts';
import { makeInProgressTaskWithRunningAttempt } from '@tests/fixtures/domain.ts';
import { noopLogger } from '@tests/fixtures/noop-logger.ts';

const SPRINT_ID = 'sprint-x' as SprintId;
const STASH = 'ralphctl/sprint-x/task-1/blocked-diff';

describe('recordInterruptedWorkUseCase', () => {
  it('points the still-running task at the saved work and drops a decision about an older diff', async () => {
    const saved: Task[] = [];
    const task = {
      ...makeInProgressTaskWithRunningAttempt(),
      quarantinedDiff: { stashMessage: STASH, entry: 'd'.repeat(40), nextAttempt: 'fresh' as const },
    };

    const result = await recordInterruptedWorkUseCase({
      task,
      sprintId: SPRINT_ID,
      stashMessage: STASH,
      stat: { files: 1, insertions: 2, deletions: 0 },
      entries: 2,
      entry: 'a'.repeat(40),
      taskRepo: {
        async update(_id, t) {
          saved.push(t);
          return Result.ok(undefined);
        },
      },
      logger: noopLogger,
    });

    expect(result.ok).toBe(true);
    expect(saved).toStrictEqual([
      {
        ...task,
        quarantinedDiff: {
          stashMessage: STASH,
          entry: 'a'.repeat(40),
          stat: { files: 1, insertions: 2, deletions: 0 },
          entries: 2,
        },
      },
    ]);
  });

  it('returns the write error', async () => {
    const error = new StorageError({ subCode: 'io', message: 'disk full' });
    const result = await recordInterruptedWorkUseCase({
      task: makeInProgressTaskWithRunningAttempt(),
      sprintId: SPRINT_ID,
      stashMessage: STASH,
      taskRepo: { update: async () => Result.error(error) },
      logger: noopLogger,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe(error);
  });
});
