import { Result } from '@src/domain/result.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';
import { withAuthHint } from '@src/integration/scm/git-auth-hint.ts';

const LOCAL_PREFIX = 'refs/remotes/origin/';
const ADVERTISED_HEAD_RE = /^ref: refs\/heads\/(\S+)\tHEAD$/m;

const failure = (message: string): Result<never, StorageError> =>
  Result.error(new StorageError({ subCode: 'io', message }));

/** The default branch this clone remembers. Offline, but often missing and possibly out of date. */
export const readCachedDefaultBranch = async (gitRunner: GitRunner, cwd: AbsolutePath): Promise<string | undefined> => {
  const ref = await gitRunner.run(cwd, ['symbolic-ref', '--quiet', `${LOCAL_PREFIX}HEAD`]);
  if (!ref.ok || ref.value.exitCode !== 0) return undefined;
  const name = ref.value.stdout.trim();
  return name.startsWith(LOCAL_PREFIX) ? name.slice(LOCAL_PREFIX.length) : undefined;
};

/**
 * Origin's default branch, asked live because the push guard depends on it. An unknown answer is an
 * error, never a guess: without the name, a push could land on the trunk.
 */
export const fetchDefaultBranch = async (
  gitRunner: GitRunner,
  cwd: AbsolutePath,
  signal?: AbortSignal
): Promise<Result<string, StorageError>> => {
  const asked = await gitRunner.run(cwd, ['ls-remote', '--symref', 'origin', 'HEAD'], { signal });
  if (!asked.ok) return Result.error(asked.error);
  if (asked.value.exitCode !== 0) {
    const origin = await gitRunner.run(cwd, ['remote', 'get-url', 'origin'], { signal });
    if (origin.ok && origin.value.exitCode !== 0) {
      return failure(
        'This repository has no remote named origin, so there is nowhere to open a pull request. Add one with `git remote add origin <url>`, or close the sprint without one.'
      );
    }
    const output = (asked.value.stderr || asked.value.stdout).trim();
    return failure(`Could not ask origin for its default branch, so nothing was pushed: ${withAuthHint(output)}`);
  }
  const name = ADVERTISED_HEAD_RE.exec(asked.value.stdout)?.[1] ?? (await readCachedDefaultBranch(gitRunner, cwd));
  if (name !== undefined) return Result.ok(name);
  return failure(
    'Nothing was pushed, because origin names no default branch. Push your base branch first, or name it with `git remote set-head origin <branch>`.'
  );
};
