import { Result } from '@src/domain/result.ts';
import type { QuarantinedDiff } from '@src/domain/entity/task.ts';
import type { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { type GitRunner, runGitChecked } from '@src/integration/io/git-runner.ts';
import { gitStashList, gitStashPop, stashEntryMatchesMessage } from '@src/integration/io/git-stash.ts';

/**
 * A task's saved work, looked up by the exact stash entry its pointer names. Several entries can
 * share the task's message (one per block or interruption, declined ones included), so the message
 * alone would pick whichever is newest.
 */

const COMMIT_ID_RE = /^[0-9a-f]{40,64}$/;
const LIST_BY_ID = ['stash', 'list', '--format=%H'] as const;

/** Lists the stack by commit id instead of subject, so the stash module's own locked list and pop match one entry. */
const listingById = (runner: GitRunner): GitRunner => ({
  run: (cwd, args, opts) => runner.run(cwd, args[0] === 'stash' && args[1] === 'list' ? LIST_BY_ID : args, opts),
});

/** Pointers written before entries were recorded name only the message: then the newest entry under it. */
const lookup = (runner: GitRunner, fact: QuarantinedDiff): { readonly runner: GitRunner; readonly key: string } =>
  fact.entry === undefined ? { runner, key: fact.stashMessage } : { runner: listingById(runner), key: fact.entry };

/** Whether the entry `fact` points at is still in the stash. */
export const savedWorkIsStashed = async (
  runner: GitRunner,
  cwd: AbsolutePath,
  fact: QuarantinedDiff
): Promise<Result<boolean, StorageError>> => {
  const target = lookup(runner, fact);
  const listed = await gitStashList(target.runner, cwd);
  if (!listed.ok) return Result.error(listed.error);
  return Result.ok(listed.value.some((entry) => stashEntryMatchesMessage(entry, target.key)));
};

/** Pop the entry `fact` points at, and no other. `{ popped: false }` when it is gone. */
export const popSavedWork = (
  runner: GitRunner,
  cwd: AbsolutePath,
  fact: QuarantinedDiff
): Promise<Result<{ readonly popped: boolean }, StorageError>> => {
  const target = lookup(runner, fact);
  return gitStashPop(target.runner, cwd, target.key);
};

/** Commit id of the newest entry under `message` — the one just pushed. `undefined` when none matches. */
export const newestStashEntry = async (
  runner: GitRunner,
  cwd: AbsolutePath,
  message: string
): Promise<Result<string | undefined, StorageError>> => {
  const listed = await runGitChecked(runner, cwd, ['stash', 'list', '--format=%H%x1f%s'], 'stash list');
  if (!listed.ok) return Result.error(listed.error);
  for (const line of listed.value.stdout.split('\n')) {
    const [id, subject] = line.split('\x1f');
    if (id === undefined || subject === undefined || !stashEntryMatchesMessage(subject, message)) continue;
    return Result.ok(COMMIT_ID_RE.test(id) ? id : undefined);
  }
  return Result.ok(undefined);
};
