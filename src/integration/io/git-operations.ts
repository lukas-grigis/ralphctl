import { Result } from '@src/domain/result.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import {
  GIT_BULK_TIMEOUT_MS,
  GIT_HOOK_TIMEOUT_MS,
  runGitChecked,
  type GitRunner,
} from '@src/integration/io/git-runner.ts';
import { withWorktreeMutex } from '@src/integration/io/git-worktree-mutex.ts';

/**
 * High-level git operations for the implement and review chains. Each takes a `GitRunner` first
 * and the cwd second. Reads bubble git failures up rather than defaulting. "Nothing to do" is
 * `Result.ok` with a payload (`{ committed: false }`), never an error used as control flow.
 */

const HEX_SHA_RE = /^[0-9a-f]{7,64}$/i;
const MERGE_BASE = 'merge-base';
// No cap on commit messages: AI signal bodies are never capped, and `commit -m` argv has ARG_MAX headroom.

export interface GitStatusEntry {
  readonly status: string;
  readonly path: string;
}

/**
 * Result of {@link gitCommitWithMessage}. Discriminated on `committed` so `headSha` is only
 * reachable on the success arm — mirrors the business-layer `CommitResult` shape the commit-task
 * leaf bridges to, keeping the "no commit → no SHA" invariant compiler-enforced on both sides.
 */
export type CommitOutcome = { readonly committed: true; readonly headSha: string } | { readonly committed: false };

/**
 * Read the porcelain status of the working tree. Returns a parsed list of entries; an empty
 * list means clean. Includes untracked files (via `--untracked-files=normal`) so the result
 * is independent of any repo or global `status.showUntrackedFiles` config — ensures all
 * callers see the same dirty-tree view, preventing silent omissions of new files.
 * Bubbles unexpected git failures (e.g. not a git repo) as StorageError — the preflight
 * gate is explicit, so silent defaults would hide real problems.
 */
export const gitStatusPorcelain = async (
  runner: GitRunner,
  cwd: AbsolutePath
): Promise<Result<readonly GitStatusEntry[], StorageError>> => {
  const result = await runGitChecked(runner, cwd, ['status', '--porcelain', '--untracked-files=normal'], 'status');
  if (!result.ok) return Result.error(result.error);
  const entries: GitStatusEntry[] = [];
  for (const line of result.value.stdout.split('\n')) {
    if (line.length === 0) continue;
    // porcelain v1: `XY <path>` (or `XY <orig> -> <path>` for renames). XY is two columns.
    const status = line.slice(0, 2);
    const rest = line.slice(2).trimStart();
    if (rest.length === 0) continue;
    const path = rest.split(' -> ').at(-1);
    if (path === undefined || path.length === 0) continue;
    entries.push({ status, path });
  }
  return Result.ok(entries);
};

/** True iff the working tree has any uncommitted changes (modified, staged, or untracked). */
export const gitHasUncommittedChanges = async (
  runner: GitRunner,
  cwd: AbsolutePath
): Promise<Result<boolean, StorageError>> => {
  const status = await gitStatusPorcelain(runner, cwd);
  if (!status.ok) return Result.error(status.error);
  return Result.ok(status.value.length > 0);
};

/**
 * The set of working-tree paths that differ from `HEAD` — the attempt's diff footprint. Used by
 * post-task-verify to scope which structured verify gates run (only gates whose `pathPrefix`
 * matches a changed path). Combines `git diff --name-only HEAD` (tracked, staged + unstaged) with
 * `git ls-files --others --exclude-standard` (untracked but not ignored) so a brand-new file in a
 * module still scopes that module's gate in.
 *
 * Returns POSIX-style, repo-root-relative paths (git emits these natively). Bubbles a
 * `StorageError` on any non-zero git exit so the caller can apply its run-ALL-gates fallback —
 * never silently returns an empty footprint on a git failure.
 */
export const gitDiffFootprint = async (
  runner: GitRunner,
  cwd: AbsolutePath
): Promise<Result<readonly string[], StorageError>> => {
  const diff = await runGitChecked(runner, cwd, ['diff', '--name-only', 'HEAD'], 'diff --name-only HEAD');
  if (!diff.ok) return Result.error(diff.error);
  const untracked = await runGitChecked(
    runner,
    cwd,
    ['ls-files', '--others', '--exclude-standard'],
    'ls-files --others'
  );
  if (!untracked.ok) return Result.error(untracked.error);
  const paths = new Set<string>();
  for (const line of `${diff.value.stdout}\n${untracked.value.stdout}`.split('\n')) {
    const path = line.trim();
    if (path.length > 0) paths.add(path);
  }
  return Result.ok([...paths]);
};

/** Resolve `HEAD` to a commit SHA. */
export const gitRevParseHead = async (runner: GitRunner, cwd: AbsolutePath): Promise<Result<string, StorageError>> => {
  const result = await runGitChecked(runner, cwd, ['rev-parse', 'HEAD'], 'rev-parse HEAD');
  if (!result.ok) return Result.error(result.error);
  const sha = result.value.stdout.trim();
  if (!HEX_SHA_RE.test(sha)) {
    return Result.error(
      new StorageError({
        subCode: 'io',
        message: `git rev-parse HEAD returned non-SHA output: '${sha}'`,
      })
    );
  }
  return Result.ok(sha);
};

/** Stage every change in the working tree (including untracked files). */
export const gitAddAll = async (runner: GitRunner, cwd: AbsolutePath): Promise<Result<void, StorageError>> => {
  return (await runGitChecked(runner, cwd, ['add', '-A'], 'add -A')).map(() => undefined);
};

/** {@link CommitOutcome} plus the hook output when a commit hook refused the commit. */
export type CommitAttemptOutcome = CommitOutcome | { readonly committed: false; readonly rejection: string };

/**
 * Tell a hook's refusal from a git failure. Git exits 1 when a commit hook says no, whatever the hook's
 * own exit code, and 128 for its own errors; it also exits 1 with nothing to commit, so staged changes
 * must still be there. Anything unproven stays a failure.
 */
const hookRejected = async (runner: GitRunner, cwd: AbsolutePath, exitCode: number): Promise<boolean> => {
  if (exitCode !== 1) return false;
  const staged = await runner.run(cwd, ['diff', '--cached', '--quiet']);
  return staged.ok && staged.value.exitCode === 1;
};

/**
 * Stage all changes and commit with the supplied message. Returns:
 *   - `{ committed: true, headSha }` on a successful commit
 *   - `{ committed: false }` if the tree was clean before staging or empty after staging
 *   - `{ committed: false, rejection }` if a commit hook refused it; the changes stay staged
 *   - `Result.error(StorageError)` for anything else, a hook that timed out included
 *
 * The message is passed via argv (no shell) so quotes / `$` / backticks / newlines are
 * preserved verbatim.
 */
export const gitTryCommit = async (
  runner: GitRunner,
  cwd: AbsolutePath,
  message: string,
  signal?: AbortSignal
): Promise<Result<CommitAttemptOutcome, StorageError>> => {
  if (message.length === 0) {
    return Result.error(new StorageError({ subCode: 'io', message: 'commit message must not be empty' }));
  }

  const beforeStage = await gitHasUncommittedChanges(runner, cwd);
  if (!beforeStage.ok) return Result.error(beforeStage.error);
  if (!beforeStage.value) return Result.ok({ committed: false });

  const staged = await gitAddAll(runner, cwd);
  if (!staged.ok) return Result.error(staged.error);

  // `git add -A` may have promoted untracked files but the index could still be empty (e.g.
  // everything was .gitignored). Re-check before commit so we surface "no changes" rather
  // than git's confusing "nothing to commit" failure path.
  const afterStage = await gitHasUncommittedChanges(runner, cwd);
  if (!afterStage.ok) return Result.error(afterStage.error);
  if (!afterStage.value) return Result.ok({ committed: false });

  const commit = await runner.run(cwd, ['commit', '-m', message], {
    timeoutMs: GIT_HOOK_TIMEOUT_MS,
    ...(signal !== undefined ? { signal } : {}),
  });
  if (!commit.ok) return Result.error(commit.error);
  const { exitCode, stdout, stderr } = commit.value;
  if (await hookRejected(runner, cwd, exitCode)) {
    return Result.ok({ committed: false, rejection: `${stdout}\n${stderr}`.trim() });
  }
  if (exitCode !== 0) return Result.error(commitFailed(stderr || stdout));
  const head = await gitRevParseHead(runner, cwd);
  if (!head.ok) return Result.error(head.error);
  return Result.ok({ committed: true, headSha: head.value });
};

const commitFailed = (output: string): StorageError =>
  new StorageError({ subCode: 'io', message: `git commit failed: ${output.trim()}` });

/** {@link gitTryCommit} for callers that treat a hook's refusal like any other failed commit. */
export const gitCommitWithMessage = async (
  runner: GitRunner,
  cwd: AbsolutePath,
  message: string,
  signal?: AbortSignal
): Promise<Result<CommitOutcome, StorageError>> => {
  const tried = await gitTryCommit(runner, cwd, message, signal);
  if (!tried.ok) return Result.error(tried.error);
  return 'rejection' in tried.value ? Result.error(commitFailed(tried.value.rejection)) : Result.ok(tried.value);
};

/** `git reset --hard HEAD` followed by `git clean -fd`. Wipes uncommitted + untracked. */
export const gitResetHard = async (runner: GitRunner, cwd: AbsolutePath): Promise<Result<void, StorageError>> => {
  const reset = await runGitChecked(runner, cwd, ['reset', '--hard', 'HEAD'], 'reset --hard');
  if (!reset.ok) return Result.error(reset.error);
  return (await runGitChecked(runner, cwd, ['clean', '-fd'], 'clean -fd')).map(() => undefined);
};

/** Unstage everything, files untouched. A path-limited stash would otherwise also record what other paths have staged. */
export const gitUnstageAll = async (runner: GitRunner, cwd: AbsolutePath): Promise<Result<void, StorageError>> => {
  return (await runGitChecked(runner, cwd, ['reset', '-q'], 'reset')).map(() => undefined);
};

/** Best common ancestor of two commits. */
export const gitMergeBase = async (
  runner: GitRunner,
  cwd: AbsolutePath,
  a: string,
  b: string
): Promise<Result<string, StorageError>> => {
  const result = await runGitChecked(runner, cwd, [MERGE_BASE, a, b], MERGE_BASE);
  if (!result.ok) return Result.error(result.error);
  const sha = result.value.stdout.trim();
  return HEX_SHA_RE.test(sha)
    ? Result.ok(sha)
    : Result.error(new StorageError({ subCode: 'io', message: `git merge-base returned non-SHA output: '${sha}'` }));
};

/** Detach HEAD at `commit` without touching files, index or the branch it was on. */
export const gitMoveHead = async (
  runner: GitRunner,
  cwd: AbsolutePath,
  commit: string
): Promise<Result<void, StorageError>> => {
  return (await runGitChecked(runner, cwd, ['update-ref', '--no-deref', 'HEAD', commit], 'update-ref')).map(
    () => undefined
  );
};

/** Put HEAD on local branch `name` without touching files or index. */
export const gitAttachHead = async (
  runner: GitRunner,
  cwd: AbsolutePath,
  name: string
): Promise<Result<void, StorageError>> => {
  return (await runGitChecked(runner, cwd, ['symbolic-ref', 'HEAD', `refs/heads/${name}`], 'symbolic-ref')).map(
    () => undefined
  );
};

/**
 * Read the short ref name of the current `HEAD`. Returns `'HEAD'` when detached — surfaced
 * verbatim so the caller can detect that case and produce a tailored error.
 */
export const gitGetCurrentBranch = async (
  runner: GitRunner,
  cwd: AbsolutePath
): Promise<Result<string, StorageError>> => {
  const result = await runGitChecked(runner, cwd, ['rev-parse', '--abbrev-ref', 'HEAD'], 'rev-parse --abbrev-ref HEAD');
  if (!result.ok) return Result.error(result.error);
  const name = result.value.stdout.trim();
  if (name.length === 0) {
    return Result.error(new StorageError({ subCode: 'io', message: 'git rev-parse returned empty branch name' }));
  }
  return Result.ok(name);
};

/** True iff `refs/heads/<name>` exists locally. Non-zero exit from `show-ref --verify --quiet` is interpreted as "absent". */
export const gitBranchExists = async (
  runner: GitRunner,
  cwd: AbsolutePath,
  name: string
): Promise<Result<boolean, StorageError>> => {
  const result = await runner.run(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`]);
  if (!result.ok) return Result.error(result.error);
  return Result.ok(result.value.exitCode === 0);
};

/**
 * Idempotent branch switch: no-op when already on `name`, fast-forward checkout when the branch
 * exists locally, otherwise create-and-switch via `checkout -b`. Mirrors v1 — the v1 design did
 * not pull from a remote first; the user owns "main is up to date" hygiene.
 */
export const gitCreateAndCheckoutBranch = async (
  runner: GitRunner,
  cwd: AbsolutePath,
  name: string,
  signal?: AbortSignal
): Promise<Result<void, StorageError>> => {
  const current = await gitGetCurrentBranch(runner, cwd);
  if (!current.ok) return Result.error(current.error);
  if (current.value === name) return Result.ok(undefined);

  const exists = await gitBranchExists(runner, cwd, name);
  if (!exists.ok) return Result.error(exists.error);

  const argv = exists.value ? ['checkout', name] : ['checkout', '-b', name];
  const checkout = await runGitChecked(runner, cwd, argv, 'checkout', { timeoutMs: GIT_HOOK_TIMEOUT_MS, signal });
  return checkout.map(() => undefined);
};

/**
 * Canonical worktree branch ref for one parallel task: `ralphctl-wt/<sprintId>/<taskId>`.
 *
 * A sibling top-level namespace, never nested under `ralphctl/`, where the generated sprint branches
 * live: git stores refs as paths, so a branch can't also be a directory, and `worktree add -b` fails for
 * a ref nested under an existing sprint branch. Pure — no
 * validation here; sprint / task ids are UUID-shaped upstream, so the result is a valid ref name.
 */
export const gitWorktreeRef = (sprintId: string, taskId: string): string => `ralphctl-wt/${sprintId}/${taskId}`;

/**
 * The worktree ref shape older runs created (`ralphctl/<sprintId>/wt-<taskId>`). Read only to adopt,
 * rescue or delete what such a run left behind — never to create a worktree.
 */
export const legacyGitWorktreeRef = (sprintId: string, taskId: string): string => `ralphctl/${sprintId}/wt-${taskId}`;

/**
 * Create a new worktree at `worktreePath` checked out on a freshly-created branch `branchName`,
 * forked from the current `HEAD` of `repoRoot` (the shared sprint branch). `git worktree add -b
 * <branch> <path>` — the `-b` form fails loudly if the branch already exists, which is the
 * behaviour we want: a stale ref from a crashed prior run must be pruned first, never silently
 * reused.
 *
 * Hook-length timeout: a fresh checkout on a large repo, LFS smudging and the post-checkout hook
 * can all outlast the runner default.
 */
export const gitWorktreeAdd = async (
  runner: GitRunner,
  repoRoot: AbsolutePath,
  worktreePath: AbsolutePath,
  branchName: string,
  signal?: AbortSignal
): Promise<Result<void, StorageError>> => {
  const result = await withWorktreeMutex(repoRoot, () =>
    runGitChecked(runner, repoRoot, ['worktree', 'add', '-b', branchName, String(worktreePath)], 'worktree add', {
      timeoutMs: GIT_HOOK_TIMEOUT_MS,
      signal,
    })
  );
  return result.map(() => undefined);
};

/**
 * Remove the worktree rooted at `worktreePath` with `--force` — drops the checkout even when the
 * worktree has uncommitted or untracked changes. Used on every exit path (success, abort, fatal)
 * so a dead worktree never strands the sprint repo. `--force` is deliberate: the worktree's
 * commits have already been folded onto the sprint branch by the time we remove it, so anything
 * left in the working tree is scratch.
 */
export const gitWorktreeRemove = async (
  runner: GitRunner,
  repoRoot: AbsolutePath,
  worktreePath: AbsolutePath
): Promise<Result<void, StorageError>> => {
  const result = await withWorktreeMutex(repoRoot, () =>
    runGitChecked(runner, repoRoot, ['worktree', 'remove', '--force', String(worktreePath)], 'worktree remove', {
      timeoutMs: GIT_BULK_TIMEOUT_MS,
    })
  );
  return result.map(() => undefined);
};

/**
 * Force-delete a local branch ref (`git branch -D <name>`). Used to drop the throwaway
 * `ralphctl-wt/<sprint>/<task>` ref a worktree was created on: `git worktree remove` deletes the
 * worktree directory and its `.git/worktrees/<name>` record but LEAVES the branch behind, so a
 * later `worktree add -b <same-ref>` (e.g. on relaunch after an aborted task) would otherwise fail
 * with "branch already exists". `gitWorktreePrune` does not cover this — it only touches worktree
 * records, not orphaned refs.
 */
export const gitDeleteBranch = async (
  runner: GitRunner,
  cwd: AbsolutePath,
  branchName: string
): Promise<Result<void, StorageError>> => {
  const result = await withWorktreeMutex(cwd, () =>
    runGitChecked(runner, cwd, ['branch', '-D', branchName], 'branch -D')
  );
  return result.map(() => undefined);
};

/**
 * Re-point git's record of the linked worktree at `worktreePath` after its directory was moved — else the
 * next `worktree prune` drops it. Runs inside the worktree, so it reaches whichever repository owns it.
 */
export const gitWorktreeRepairHere = async (
  runner: GitRunner,
  worktreePath: AbsolutePath
): Promise<Result<void, StorageError>> => {
  return (await runGitChecked(runner, worktreePath, ['worktree', 'repair'], 'worktree repair')).map(() => undefined);
};

/**
 * Prune worktree administrative bookkeeping for worktrees whose directory has already vanished.
 * `git worktree prune` is idempotent and cheap — it only touches `.git/worktrees/<name>` records,
 * the same pointer-file machinery `git-exclude.ts` resolves through. Safe to call defensively
 * before re-adding a worktree whose path was deleted out from under git.
 */
export const gitWorktreePrune = async (
  runner: GitRunner,
  repoRoot: AbsolutePath
): Promise<Result<void, StorageError>> => {
  const result = await withWorktreeMutex(repoRoot, () =>
    runGitChecked(runner, repoRoot, ['worktree', 'prune'], 'worktree prune')
  );
  return result.map(() => undefined);
};

/**
 * Fold a worktree branch onto the current branch of `repoRoot` (the shared sprint branch),
 * preserving linear history so the sprint lands as one branch → one PR.
 *
 *   1. `git merge --ff-only <branch>` — the common case: the worktree forked from the sprint tip
 *      and no sibling has folded since, so a fast-forward moves the sprint branch pointer with no
 *      new commit. Linear by construction.
 *   2. On ff failure (a sibling folded first, so the sprint branch has advanced), cherry-pick the
 *      commits unique to `<branch>` — `git cherry-pick <merge-base>..<branch>` — replaying them on
 *      top of the now-advanced sprint branch. Still linear; still one branch.
 *
 * A cherry-pick conflict SURFACES AS AN ERROR (the caller maps it to task `blocked`). Before
 * returning the error we `git cherry-pick --abort` so the sprint branch is left clean and the
 * already-folded siblings stay landed — the conflicted task is the only casualty.
 *
 * Folds must be serialised by the caller (one held lock, `base.tasks` order); this function does
 * not lock — concurrent folds onto the same branch would corrupt the merge state.
 *
 * `signal` kills the merge or cherry-pick (and a hung hook with it). A fast-forward killed after it
 * moved the branch — in a post-merge hook — still counts as folded.
 */
export const gitFoldBranch = async (
  runner: GitRunner,
  repoRoot: AbsolutePath,
  branchName: string,
  signal?: AbortSignal
): Promise<Result<void, StorageError>> => {
  const ff = await runner.run(repoRoot, ['merge', '--ff-only', branchName], { timeoutMs: GIT_HOOK_TIMEOUT_MS, signal });
  if (!ff.ok) return (await branchLanded(runner, repoRoot, branchName)) ? Result.ok(undefined) : Result.error(ff.error);
  if (ff.value.exitCode === 0) return Result.ok(undefined);

  // Not fast-forwardable — the sprint branch advanced under us. Replay the branch's unique
  // commits via cherry-pick of `<merge-base>..<branch>`.
  const base = await gitMergeBase(runner, repoRoot, 'HEAD', branchName);
  if (!base.ok) return Result.error(base.error);

  const pick = await runner.run(repoRoot, ['cherry-pick', `${base.value}..${branchName}`], {
    timeoutMs: GIT_HOOK_TIMEOUT_MS,
    signal,
  });
  if (pick.ok && pick.value.exitCode === 0) return Result.ok(undefined);
  // A conflict, or a pick the runner killed mid-sequence. Abort so the sprint branch is left clean —
  // folded siblings stay landed; only this task is blocked. Best-effort and never cancelled (it is
  // the cleanup): surface the original failure regardless of whether the abort itself errored.
  await runner.run(repoRoot, ['cherry-pick', '--abort']);
  if (!pick.ok) return Result.error(pick.error);
  return Result.error(
    new StorageError({
      subCode: 'io',
      message: `git cherry-pick failed (conflict folding ${branchName}): ${(pick.value.stderr || pick.value.stdout).trim()}`,
    })
  );
};

/** True when `branchName` is already contained in `HEAD` — nothing of it is left to fold. */
const branchLanded = async (runner: GitRunner, repoRoot: AbsolutePath, branchName: string): Promise<boolean> => {
  const ancestor = await runner.run(repoRoot, [MERGE_BASE, '--is-ancestor', branchName, 'HEAD']);
  return ancestor.ok && ancestor.value.exitCode === 0;
};
