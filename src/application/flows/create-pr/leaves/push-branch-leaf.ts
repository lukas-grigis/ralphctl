import { Result } from '@src/domain/result.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import { GIT_HOOK_TIMEOUT_MS } from '@src/integration/io/git-runner.ts';
import { withAuthHint } from '@src/integration/scm/git-auth-hint.ts';
import type { Element } from '@src/application/chain/element.ts';
import { leaf } from '@src/application/chain/build/leaf.ts';

import type { CreatePrCtx } from '@src/application/flows/create-pr/ctx.ts';
import type { CreatePrDeps } from '@src/application/flows/create-pr/deps.ts';
import { assertSprintEligible } from '@src/application/flows/create-pr/eligibility.ts';
import { type PrBranches, resolvePrBranches } from '@src/application/flows/create-pr/head-branch.ts';

interface PushBranchInput {
  readonly sprintId: CreatePrCtx['input']['sprintId'];
  readonly cwd: AbsolutePath;
  readonly base?: string;
}

/**
 * Push the sprint branch to `origin` before `gh` / `glab` is asked to open a PR.
 *
 * Why: `gh pr create` / `glab mr create` both require the head branch to exist on the
 * remote — when ralphctl runs in a non-TTY spawn the platform CLI can't prompt the user
 * to push, so the call fails opaquely. This leaf surfaces and fixes that failure mode by
 * doing a plain `git push -u origin` of that one branch first.
 *
 * Guard ({@link resolvePrBranches}): refuses to push when the working tree is sitting on something
 * other than the sprint's recorded branch, and refuses every base branch, however it was reached. A
 * sprint that stayed on the current branch (stored `''`) pins nothing, so the checked-out branch is
 * pushed. The resolved names ride `ctx.headBranch` and `ctx.baseBranch` so the PR opens from exactly the branch that was
 * pushed.
 *
 * Plain push — no `--force`, no `--force-with-lease`. If the
 * remote has diverged (someone else pushed to the same ref), the harness must surface the
 * failure rather than overwrite remote history.
 */
export const createPushBranchLeaf = (deps: CreatePrDeps): Element<CreatePrCtx> =>
  leaf<CreatePrCtx, PushBranchInput, PrBranches | undefined>('push-branch', {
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

        const branches = await resolvePrBranches(
          deps.gitRunner,
          {
            cwd: input.cwd,
            sprint: sprint.value,
            stored,
            ...(input.base !== undefined ? { base: input.base } : {}),
          },
          signal
        );
        if (!branches.ok) return Result.error(branches.error);
        const branch = branches.value.head;

        deps.eventBus.publish({
          type: 'log',
          level: 'info',
          message: `create-pr: pushing ${branch} to origin`,
          meta: { sprintId: String(input.sprintId), branch },
          at: deps.clock(),
        });

        // Both sides spelled out: with `push.default=upstream` a bare name goes to the branch it tracks, often the trunk.
        const refspec = `refs/heads/${branch}:refs/heads/${branch}`;
        const pushed = await deps.gitRunner.run(input.cwd, ['push', '-u', 'origin', refspec], {
          timeoutMs: GIT_HOOK_TIMEOUT_MS,
          ...(signal !== undefined ? { signal } : {}),
        });
        if (!pushed.ok) return Result.error(pushed.error);
        if (pushed.value.exitCode !== 0) {
          return Result.error(
            new StorageError({
              subCode: 'io',
              message: `git push failed: ${withAuthHint((pushed.value.stderr || pushed.value.stdout).trim())}`,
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

        return Result.ok(branches.value);
      },
    },
    input: (c) => ({
      sprintId: c.input.sprintId,
      cwd: c.input.cwd,
      ...(c.input.base !== undefined ? { base: c.input.base } : {}),
    }),
    output: (c, branches) =>
      branches !== undefined ? { ...c, headBranch: branches.head, baseBranch: branches.base } : c,
    label: 'Push branch',
  });
