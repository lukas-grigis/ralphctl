import { Result } from '@src/domain/result.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import { InvalidStateError } from '@src/domain/value/error/invalid-state-error.ts';
import { DETACHED_HEAD, generateBranchName } from '@src/integration/io/branch-name.ts';
import { gitGetCurrentBranch } from '@src/integration/io/git-operations.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';

export interface CheckedOutHeadInput {
  readonly cwd: AbsolutePath;
  readonly base: string;
  readonly sprint: Pick<Sprint, 'id' | 'slug'>;
}

/**
 * Head branch for a sprint that stayed on the current branch (stored branch `''`): whatever is
 * checked out now. Refuses only when that cannot carry a PR, and names the command that fixes it.
 */
export const resolveCheckedOutHead = async (
  gitRunner: GitRunner,
  input: CheckedOutHeadInput
): Promise<Result<string, DomainError>> => {
  const current = await gitGetCurrentBranch(gitRunner, input.cwd);
  if (!current.ok) return Result.error(current.error);
  const detached = current.value === DETACHED_HEAD;
  if (!detached && current.value !== input.base) return Result.ok(current.value);

  const command = `git switch -c ${generateBranchName(String(input.sprint.slug), String(input.sprint.id))}`;
  const where = detached ? 'no branch is checked out' : `this sprint's work is on ${input.base}`;
  return Result.error(
    new InvalidStateError({
      entity: 'sprint-execution',
      currentState: detached ? 'detached-head' : 'on-base-branch',
      attemptedAction: 'create-pr',
      // Command first, so a narrow terminal does not wrap it in the middle.
      message: `Run \`${command}\` first, because ${where} and a pull request needs its own branch (repository: ${String(input.cwd)}).`,
    })
  );
};
