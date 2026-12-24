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
 * `undefined` when there are none. An error when git couldn't tell or couldn't move HEAD: the worktree
 * is untouched, and saving its uncommitted part alone would pass for all of the work.
 */
export const reopenUnlandedCommits = async (
  runner: GitRunner,
  target: UnlandedTarget,
  logger: Logger
): Promise<Result<ReopenedCommits | undefined, StorageError>> => {
  const { taskId, branchRef } = target;
  const base = await forkPoint(runner, target);
  if (!base.ok) return Result.error(base.error);
  if (base.value === undefined) return Result.ok(undefined);
  const moved = await gitMoveHead(runner, target.worktreePath, base.value);
  if (!moved.ok) return Result.error(moved.error);
  return Result.ok({
    undo: async () => {
      const attached = await gitAttachHead(runner, target.worktreePath, branchRef);
      if (attached.ok) return;
      logger.warn('could not put the kept worktree back on its branch', {
        taskId,
        branchRef,
        error: attached.error.message,
      });
    },
  });
};
