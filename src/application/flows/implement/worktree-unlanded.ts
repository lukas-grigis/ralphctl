import { Result } from '@src/domain/result.ts';
import type { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import type { Logger } from '@src/business/observability/logger.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';
import { gitAttachHead, gitMergeBase, gitMoveHead } from '@src/integration/io/git-operations.ts';
import { gitUniqueCommitCount } from '@src/integration/io/git-ref-rescue.ts';

export interface UnlandedTarget {
  readonly repoRoot: AbsolutePath;
  readonly worktreePath: AbsolutePath;
  readonly branchRef: string;
  readonly taskId: string;
}

/** Commits of the task put back into the worktree as uncommitted changes; the branch ref still holds them. */
export interface ReopenedCommits {
  /** Put HEAD back on the branch, for a worktree that has to stay adoptable. */
  readonly undo: () => Promise<void>;
}

/** Where the branch left the sprint branch, or `undefined` when it holds no commit of its own. */
const forkPoint = async (
  runner: GitRunner,
  target: UnlandedTarget
): Promise<Result<string | undefined, StorageError>> => {
  const unlanded = await gitUniqueCommitCount(runner, target.repoRoot, 'HEAD', target.branchRef);
  if (!unlanded.ok) return Result.error(unlanded.error);
  if (unlanded.value === 0) return Result.ok(undefined);
  return gitMergeBase(runner, target.repoRoot, 'HEAD', target.branchRef);
};

/**
 * Turn the task's commits the sprint branch lacks back into uncommitted changes, so one stash entry
 * holds all of its work. Only the worktree's HEAD moves: files, index and the branch ref stay.
 *
 * `undefined` when there are none, or when git couldn't tell: the caller then saves the uncommitted
 * part alone and keeps the ref, which still holds the commits.
 */
export const reopenUnlandedCommits = async (
  runner: GitRunner,
  target: UnlandedTarget,
  logger: Logger
): Promise<ReopenedCommits | undefined> => {
  const { taskId, branchRef } = target;
  const base = await forkPoint(runner, target);
  if (base.ok && base.value === undefined) return undefined;
  const moved = base.ok && base.value !== undefined ? await gitMoveHead(runner, target.worktreePath, base.value) : base;
  if (!moved.ok) {
    logger.warn('could not add the task’s commits to its saved work — they stay on the worktree branch', {
      taskId,
      branchRef,
      error: moved.error.message,
    });
    return undefined;
  }
  return {
    undo: async () => {
      const attached = await gitAttachHead(runner, target.worktreePath, branchRef);
      if (attached.ok) return;
      logger.warn('could not put the kept worktree back on its branch', {
        taskId,
        branchRef,
        error: attached.error.message,
      });
    },
  };
};
