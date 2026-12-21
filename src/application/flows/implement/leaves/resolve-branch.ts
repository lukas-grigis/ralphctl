import { Result } from '@src/domain/result.ts';
import type { Logger } from '@src/business/observability/logger.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import { InvalidStateError } from '@src/domain/value/error/invalid-state-error.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import type { SprintExecution } from '@src/domain/entity/sprint-execution.ts';
import { setExecutionBranch } from '@src/domain/entity/sprint-execution.ts';
import type { Save } from '@src/domain/repository/_base/save.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';
import { gitCreateAndCheckoutBranch, gitGetCurrentBranch } from '@src/integration/io/git-operations.ts';
import {
  branchNameProblem,
  DETACHED_HEAD,
  generateBranchName,
  isValidBranchName,
} from '@src/integration/io/branch-name.ts';
import type { Choice, InteractivePrompt } from '@src/business/interactive/prompt.ts';
import type { Element } from '@src/application/chain/element.ts';
import { leaf } from '@src/application/chain/build/leaf.ts';
import { assertCtxField } from '@src/application/flows/_shared/_engine/assert-ctx-field.ts';
import type { ImplementCtx } from '@src/application/flows/implement/ctx.ts';

/** Domain entity tag and leaf name, reused across this leaf's error states. */
const SPRINT_EXECUTION_ENTITY = 'sprint-execution';
const RESOLVE_BRANCH = 'resolve-branch';
const PRE_RESOLVE_BRANCH = 'pre-resolve-branch';
const LOGGER_NAME = 'branch.resolve';

/**
 * One-shot leaf — pins every repo touched by the sprint to its designated branch before any
 * task runs.
 *
 * First run (execution.branch === null): ask where the work should go — a new
 * `ralphctl/<sprint-slug>-<short id>` branch (preselected), the current branch, or a typed name.
 * The answer is persisted on the SprintExecution so subsequent runs skip the question.
 *
 * Resume (execution.branch is a non-empty string): reuse it verbatim.
 *
 * Stay (execution.branch === ''): the user picked the current branch. Skip checkout and leave
 * `ctx.expectedBranch` undefined so per-task `branch-preflight` becomes a no-op.
 *
 * For a new or typed branch the leaf calls `git checkout` at every cwd in `opts.cwds` (the unique
 * set of repos referenced by the sprint's todo tasks). The op is idempotent: no-op when already on
 * the branch, plain checkout when the branch exists locally, `-b` otherwise. No remote fetch /
 * pull — branch hygiene against `origin/main` is the user's job. Multi-repo projects get the same
 * branch name in each affected repo so per-task commits land on the right ref regardless of which
 * repo the task targets.
 *
 * Failure semantics: any error from persistence, git, or the prompt is fatal. Implementation
 * must not run against an unverified working tree. A prompt cancellation (Ctrl-C / Esc) is
 * propagated verbatim as the port's `AbortError` so the runner renders a clean abort rather
 * than a hard failure banner — the error is not re-wrapped as an `InvalidStateError`.
 */

export interface ResolveBranchLeafDeps {
  readonly gitRunner: GitRunner;
  readonly sprintExecutionRepo: Save<SprintExecution>;
  readonly interactive: InteractivePrompt;
  readonly logger: Logger;
}

export interface ResolveBranchLeafOpts {
  /**
   * Unique set of repository working-tree paths to pin to the sprint branch. Derived from the
   * tasks the implement chain will run; empty when the sprint has no runnable tasks (in which
   * case the caller shouldn't have composed this leaf in).
   */
  readonly cwds: readonly AbsolutePath[];
}

interface ResolveBranchInput {
  readonly execution: SprintExecution;
  readonly sprint: Sprint;
}

interface ResolveBranchOutput {
  readonly execution: SprintExecution;
  /** Empty string ⇒ the sprint stays on the current branch; non-empty ⇒ the checked-out branch. */
  readonly branch: string;
}

type Strategy = 'new' | 'stay' | 'custom';

const askCustomName = async (interactive: InteractivePrompt): Promise<Result<string, DomainError>> => {
  // `validate` holds the prompt with the reason on screen, so a bad name never ends the run.
  const answer = await interactive.askText('Branch name', { validate: (raw) => branchNameProblem(raw.trim()) });
  // A cancel arrives here as an AbortError; pass it on unchanged so the run ends as cancelled, not failed.
  if (!answer.ok) return Result.error(answer.error);
  return Result.ok(answer.value);
};

/** Create PR targets `main` unless told otherwise; `master` is the same branch in older repositories. */
const isBaseBranch = (name: string): boolean => name === 'main' || name === 'master';

/** The distinct branches checked out across the repos; one git cannot name is left out. */
const currentBranches = async (gitRunner: GitRunner, cwds: readonly AbsolutePath[]): Promise<readonly string[]> => {
  const names = new Set<string>();
  for (const cwd of cwds) {
    const current = await gitGetCurrentBranch(gitRunner, cwd);
    if (current.ok) names.add(current.value);
  }
  return [...names];
};

const stayChoice = (branches: readonly string[]): Choice<Strategy> => {
  const [only] = branches;
  if (branches.length === 1 && only === DETACHED_HEAD) {
    return {
      label: 'Stay on the current commit',
      value: 'stay',
      description: 'no branch is checked out, so no pull request is possible',
    };
  }
  const base = branches.find(isBaseBranch);
  const single = branches.length === 1;
  const where = branches.length > 1 ? `commits land on ${branches.join(' and ')}` : 'commits land there';
  const noPr = base === undefined ? '' : `, and no pull request is possible${single ? '' : ` from ${base}`}`;
  return {
    label: `Stay on ${single && only !== undefined ? only : 'the current branch'}`,
    value: 'stay',
    description: `${where}${noPr}`,
  };
};

const resolveFirstRun = async (
  deps: ResolveBranchLeafDeps,
  sprint: Sprint,
  cwds: readonly AbsolutePath[]
): Promise<Result<string, DomainError>> => {
  const generated = generateBranchName(String(sprint.slug), String(sprint.id));
  // The first option is the preselected one.
  const choice = await deps.interactive.askChoice<Strategy>('Where should the work go?', [
    { label: `New branch ${generated} (recommended)`, value: 'new' },
    stayChoice(await currentBranches(deps.gitRunner, cwds)),
    { label: 'Type a branch name', value: 'custom' },
  ]);
  // A cancel arrives here as an AbortError; pass it on unchanged so the run ends as cancelled, not failed.
  if (!choice.ok) return Result.error(choice.error);
  switch (choice.value) {
    case 'new':
      return Result.ok(generated);
    case 'stay':
      return Result.ok('');
    case 'custom':
      return askCustomName(deps.interactive);
  }
};

/** Check `branch` out in every repo; the empty name means "stay", so nothing is touched. */
const checkoutEverywhere = async (
  deps: ResolveBranchLeafDeps,
  cwds: readonly AbsolutePath[],
  branch: string,
  signal: AbortSignal | undefined
): Promise<Result<void, DomainError>> => {
  if (branch === '') return Result.ok(undefined);
  if (!isValidBranchName(branch)) {
    return Result.error(
      new InvalidStateError({
        entity: SPRINT_EXECUTION_ENTITY,
        currentState: PRE_RESOLVE_BRANCH,
        attemptedAction: RESOLVE_BRANCH,
        message: `resolve-branch: invalid branch name '${branch}'`,
      })
    );
  }
  for (const cwd of cwds) {
    const checkout = await gitCreateAndCheckoutBranch(deps.gitRunner, cwd, branch, signal);
    if (!checkout.ok) return Result.error(checkout.error);
    deps.logger.named(LOGGER_NAME).info(`checked out '${branch}' at ${String(cwd)}`);
  }
  return Result.ok(undefined);
};

export const resolveBranchLeaf = (deps: ResolveBranchLeafDeps, opts: ResolveBranchLeafOpts): Element<ImplementCtx> =>
  leaf<ImplementCtx, ResolveBranchInput, ResolveBranchOutput>(RESOLVE_BRANCH, {
    useCase: {
      execute: async (input, signal) => {
        const log = deps.logger.named(LOGGER_NAME);
        const { execution, sprint } = input;

        if (execution.branch !== null) {
          log.debug('reusing existing sprint branch', { sprintId: execution.sprintId, branch: execution.branch });
          const reused = await checkoutEverywhere(deps, opts.cwds, execution.branch, signal);
          if (!reused.ok) return Result.error(reused.error);
          return Result.ok({ execution, branch: execution.branch });
        }

        const resolved = await resolveFirstRun(deps, sprint, opts.cwds);
        if (!resolved.ok) return Result.error(resolved.error);
        const branch = resolved.value;
        // Checkout before save: a name git refuses must not be stored, or every later run fails on it.
        const checkout = await checkoutEverywhere(deps, opts.cwds, branch, signal);
        if (!checkout.ok) return Result.error(checkout.error);
        const assigned = setExecutionBranch(execution, branch);
        const saved = await deps.sprintExecutionRepo.save(assigned);
        if (!saved.ok) return Result.error(saved.error);
        log.info(branch === '' ? 'sprint stays on the current branch' : `assigned branch '${branch}' to sprint`, {
          sprintId: execution.sprintId,
          branch,
        });
        return Result.ok({ execution: assigned, branch });
      },
    },
    input: (ctx) => {
      if (ctx.execution === undefined) {
        throw new InvalidStateError({
          entity: 'chain',
          currentState: PRE_RESOLVE_BRANCH,
          attemptedAction: RESOLVE_BRANCH,
          message: 'resolve-branch: ctx.execution is undefined — load-sprint-execution must run first',
        });
      }
      return { execution: ctx.execution, sprint: assertCtxField(ctx, 'sprint', RESOLVE_BRANCH, PRE_RESOLVE_BRANCH) };
    },
    output: (ctx, out) => {
      const next: ImplementCtx = { ...ctx, execution: out.execution };
      // Only stamp expectedBranch when a real branch was checked out — a sprint that stays on the
      // current branch pins nothing, so the per-task branch-preflight must not enforce one.
      if (out.branch === '') return next;
      return { ...next, expectedBranch: out.branch };
    },
    label: 'Resolve branch',
  });
