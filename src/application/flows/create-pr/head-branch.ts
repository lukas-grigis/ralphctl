import { Result } from '@src/domain/result.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import { InvalidStateError } from '@src/domain/value/error/invalid-state-error.ts';
import { DETACHED_HEAD, generateBranchName, isBaseBranch } from '@src/integration/io/branch-name.ts';
import { gitGetCurrentBranch } from '@src/integration/io/git-operations.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';
import { fetchDefaultBranch } from '@src/integration/scm/remote-default-branch.ts';

export interface PrBranchesInput {
  readonly cwd: AbsolutePath;
  readonly sprint: Pick<Sprint, 'id' | 'slug'>;
  /** Branch recorded on the sprint; `''` when it stayed on whatever was checked out. */
  readonly stored: string;
  /** Branch to open the pull request against; origin's default branch when omitted. */
  readonly base?: string;
}

export interface PrBranches {
  readonly head: string;
  readonly base: string;
}

const refuse = (currentState: string, message: string): Result<never, InvalidStateError> =>
  Result.error(
    new InvalidStateError({ entity: 'sprint-execution', currentState, attemptedAction: 'create-pr', message })
  );

const refuseBaseBranch = (input: PrBranchesInput, current: string): Result<never, InvalidStateError> => {
  const workIsElsewhere = input.stored !== '' && input.stored !== current;
  const detached = current === DETACHED_HEAD && !workIsElsewhere;
  const where = detached
    ? 'no branch is checked out'
    : `this sprint's work is on ${workIsElsewhere ? input.stored : current}`;
  const startPoint = workIsElsewhere ? ` ${input.stored}` : '';
  const command = `git switch -c ${generateBranchName(String(input.sprint.slug), String(input.sprint.id))}${startPoint}`;
  return refuse(
    detached ? 'detached-head' : 'on-base-branch',
    // Command first, so a narrow terminal does not wrap it in the middle.
    `Run \`${command}\` first, because ${where} and a pull request needs its own branch (repository: ${String(input.cwd)}).`
  );
};

const carriesWorkOf = async (gitRunner: GitRunner, cwd: AbsolutePath, stored: string): Promise<boolean> => {
  if (stored === '') return true;
  const contained = await gitRunner.run(cwd, ['merge-base', '--is-ancestor', `refs/heads/${stored}`, 'HEAD']);
  return contained.ok && contained.value.exitCode === 0;
};

/**
 * The one check between a sprint and `git push`: which branch the pull request opens from, and
 * against which. Refuses every base branch — the requested one, `main` / `master`, origin's default.
 *
 * A sprint recorded on a base branch pins nothing: once its work sits on a branch of its own, that
 * one is used, so the command named in the refusal is enough to get going.
 */
export const resolvePrBranches = async (
  gitRunner: GitRunner,
  input: PrBranchesInput,
  signal?: AbortSignal
): Promise<Result<PrBranches, DomainError>> => {
  const checkedOut = await gitGetCurrentBranch(gitRunner, input.cwd);
  if (!checkedOut.ok) return Result.error(checkedOut.error);
  const current = checkedOut.value;
  const remoteDefault = await fetchDefaultBranch(gitRunner, input.cwd, signal);
  if (!remoteDefault.ok) return Result.error(remoteDefault.error);

  const isBase = (name: string): boolean => name === input.base || isBaseBranch(name, remoteDefault.value);
  const branches = Result.ok({ head: current, base: input.base ?? remoteDefault.value });

  if (input.stored !== '' && !isBase(input.stored)) {
    if (current === input.stored) return branches;
    return refuse(
      'wrong-branch',
      `create-pr: checked out '${current}' but sprint branch is '${input.stored}' — switch first`
    );
  }
  if (current === DETACHED_HEAD || isBase(current)) return refuseBaseBranch(input, current);
  if (!(await carriesWorkOf(gitRunner, input.cwd, input.stored))) return refuseBaseBranch(input, current);
  return branches;
};
