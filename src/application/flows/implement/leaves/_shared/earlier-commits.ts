import type { InProgressTask } from '@src/domain/entity/task.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';

/**
 * Commits this task's own attempts already landed on the current branch, oldest first, runs before an
 * unblock included. A list rather than one base commit: other tasks may have committed in between.
 * A commit the branch no longer contains is left out, because its work isn't in the tree either.
 */
export const listEarlierCommits = async (
  gitRunner: GitRunner,
  cwd: AbsolutePath,
  task: Pick<InProgressTask, 'attempts' | 'retiredAttempts'>
): Promise<readonly string[]> => {
  const attempts = [...(task.retiredAttempts ?? []).flatMap((run) => run.attempts), ...task.attempts];
  const commits: string[] = [];
  for (const { commitSha } of attempts) {
    if (commitSha === undefined) continue;
    const onBranch = await gitRunner.run(cwd, ['merge-base', '--is-ancestor', String(commitSha), 'HEAD']);
    // A git that can't run proves nothing, so the recorded commit stays listed.
    if (!onBranch.ok || onBranch.value.exitCode === 0) commits.push(String(commitSha));
  }
  return commits;
};
