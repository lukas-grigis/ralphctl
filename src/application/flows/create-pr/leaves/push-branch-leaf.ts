import { Result } from '@src/domain/result.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import { InvalidStateError } from '@src/domain/value/error/invalid-state-error.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import { gitGetCurrentBranch } from '@src/integration/io/git-operations.ts';
import { GIT_HOOK_TIMEOUT_MS } from '@src/integration/io/git-runner.ts';
import type { Element } from '@src/application/chain/element.ts';
import { leaf } from '@src/application/chain/build/leaf.ts';

import type { CreatePrCtx } from '@src/application/flows/create-pr/ctx.ts';
import type { CreatePrDeps } from '@src/application/flows/create-pr/deps.ts';
import { assertSprintEligible } from '@src/application/flows/create-pr/eligibility.ts';
import { resolveCheckedOutHead } from '@src/application/flows/create-pr/head-branch.ts';

// git runs without a terminal to prompt on, so missing credentials must come from a helper or agent.
// Only ssh's key rejection — a hook's own "Permission denied" (a non-executable script) is no credential issue.
const AUTH_FAILURE_RE =
  /terminal prompts disabled|could not read (?:username|password)|authentication failed|permission denied \([\w,-]*publickey|host key verification failed/i;
const AUTH_HINT =
  ' — configure a git credential helper (e.g. `gh auth setup-git`) or load your key into an SSH agent; ralphctl cannot answer a credential prompt';

const pushFailureMessage = (output: string): string =>
  `git push failed: ${output}${AUTH_FAILURE_RE.test(output) ? AUTH_HINT : ''}`;

interface PushBranchInput {
  readonly sprintId: CreatePrCtx['input']['sprintId'];
  readonly cwd: AbsolutePath;
  readonly base: string;
}

/** The branch to push: the stored one (which must be checked out), or the checked-out one when none is pinned. */
const resolveHead = async (
  deps: CreatePrDeps,
  input: PushBranchInput,
  sprint: Sprint,
  stored: string
): Promise<Result<string, DomainError>> => {
  if (stored === '') return resolveCheckedOutHead(deps.gitRunner, { cwd: input.cwd, base: input.base, sprint });
  const current = await gitGetCurrentBranch(deps.gitRunner, input.cwd);
  if (!current.ok) return Result.error(current.error);
  if (current.value === stored) return Result.ok(stored);
  return Result.error(
    new InvalidStateError({
      entity: 'sprint-execution',
      currentState: 'wrong-branch',
      attemptedAction: 'create-pr',
      message: `create-pr: checked out '${current.value}' but sprint branch is '${stored}' — switch first`,
    })
  );
};

/**
 * Push the sprint branch to `origin` before `gh` / `glab` is asked to open a PR.
 *
 * Why: `gh pr create` / `glab mr create` both require the head branch to exist on the
 * remote — when ralphctl runs in a non-TTY spawn the platform CLI can't prompt the user
 * to push, so the call fails opaquely. This leaf surfaces and fixes that failure mode by
 * doing a plain `git push -u origin <branch>` first.
 *
 * Drift guard: the leaf reads the current branch via `git rev-parse --abbrev-ref HEAD` and
 * refuses to push when the working tree is sitting on something other than the sprint's
 * recorded branch — preventing a misconfigured cwd from pushing the wrong ref under the
 * sprint's name. A sprint that stayed on the current branch (stored `''`) pins nothing, so the
 * checked-out branch is pushed, unless it is the base branch. The resolved name rides
 * `ctx.headBranch` so the PR opens from exactly the branch that was pushed.
 *
 * Plain `git push -u origin <branch>` — no `--force`, no `--force-with-lease`. If the
 * remote has diverged (someone else pushed to the same ref), the harness must surface the
 * failure rather than overwrite remote history.
 */
export const createPushBranchLeaf = (deps: CreatePrDeps): Element<CreatePrCtx> =>
  leaf<CreatePrCtx, PushBranchInput, string | undefined>('push-branch', {
    useCase: {
      async execute(input, signal) {
        // Gate before any remote side effect or AI spend.
        const sprint = await deps.sprintRepo.findById(input.sprintId);
        if (!sprint.ok) return Result.error(sprint.error);
        const eligible = assertSprintEligible(sprint.value);
        if (!eligible.ok) return Result.error(eligible.error);

        const execLoaded = await deps.sprintExecutionRepo.findById(input.sprintId);
        if (!execLoaded.ok) return Result.error(execLoaded.error);
        const stored = execLoaded.value.branch;
        if (stored === null) {
          // The create-pr leaf carries the canonical "no branch" guard and will surface a
          // more descriptive InvalidStateError. Pre-empting it here would be redundant; the
          // push leaf simply has nothing to push and short-circuits.
          return Result.ok(undefined);
        }

        const head = await resolveHead(deps, input, sprint.value, stored);
        if (!head.ok) return Result.error(head.error);
        const branch = head.value;

        deps.eventBus.publish({
          type: 'log',
          level: 'info',
          message: `create-pr: pushing ${branch} to origin`,
          meta: { sprintId: String(input.sprintId), branch },
          at: deps.clock(),
        });

        const pushed = await deps.gitRunner.run(input.cwd, ['push', '-u', 'origin', branch], {
          timeoutMs: GIT_HOOK_TIMEOUT_MS,
          ...(signal !== undefined ? { signal } : {}),
        });
        if (!pushed.ok) return Result.error(pushed.error);
        if (pushed.value.exitCode !== 0) {
          return Result.error(
            new StorageError({
              subCode: 'io',
              message: pushFailureMessage((pushed.value.stderr || pushed.value.stdout).trim()),
            })
          );
        }

        deps.eventBus.publish({
          type: 'log',
          level: 'info',
          message: `create-pr: ${branch} pushed (or already up to date)`,
          meta: { sprintId: String(input.sprintId), branch },
          at: deps.clock(),
        });

        return Result.ok(branch);
      },
    },
    input: (c) => ({ sprintId: c.input.sprintId, cwd: c.input.cwd, base: c.input.base }),
    output: (c, headBranch) => (headBranch !== undefined ? { ...c, headBranch } : c),
    label: 'Push branch',
  });
