import { describe, expect, it } from 'vitest';
import { Result } from '@src/domain/result.ts';
import { AbortError } from '@src/domain/value/error/abort-error.ts';
import { ErrorCode } from '@src/domain/value/error/error-code.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import {
  createSprintExecution,
  setExecutionBranch,
  type SprintExecution,
} from '@src/domain/entity/sprint-execution.ts';
import type { Save } from '@src/domain/repository/_base/save.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { AskTextOptions, Choice, InteractivePrompt } from '@src/business/interactive/prompt.ts';
import { generateBranchName } from '@src/integration/io/branch-name.ts';
import { absolutePath, makePlannedSprint } from '@tests/fixtures/domain.ts';
import { noopLogger } from '@tests/fixtures/noop-logger.ts';
import {
  resolveBranchLeaf,
  type ResolveBranchLeafDeps,
} from '@src/application/flows/implement/leaves/resolve-branch.ts';
import type { ImplementCtx } from '@src/application/flows/implement/ctx.ts';

/**
 * The resolve-branch leaf pins the sprint's working tree to a branch on first run, asking the
 * operator how to proceed. A prompt cancellation (Ctrl-C / Esc) surfaces through the
 * InteractivePrompt port's Result channel as an AbortError — the leaf MUST propagate it verbatim
 * (carrying `ErrorCode.Aborted`) so the chain runner renders a clean abort, not a hard failure
 * banner from a re-wrapped InvalidStateError.
 */

const sprint = makePlannedSprint();
const RECOMMENDED = generateBranchName(String(sprint.slug), String(sprint.id));
const CWD = absolutePath('/tmp/repo');

/** First-run execution — `branch === null` triggers the interactive branch question. */
const firstRunCtx = (): ImplementCtx => ({
  sprintId: sprint.id,
  sprint,
  execution: createSprintExecution({ sprintId: sprint.id }),
});

/** Every repo reports its scripted branch; checkouts are recorded, or fail when `failCheckout` is set. */
const fakeGit = (
  branches: Readonly<Record<string, string>>,
  opts: { readonly failCheckout?: boolean; readonly defaults?: Readonly<Record<string, string>> } = {}
): { readonly runner: GitRunner; readonly checkouts: string[][] } => {
  const checkouts: string[][] = [];
  const runner: GitRunner = {
    async run(cwd, args) {
      if (args[0] === 'rev-parse') {
        return Result.ok({ stdout: `${branches[String(cwd)] ?? ''}\n`, stderr: '', exitCode: 0 });
      }
      if (args[0] === 'symbolic-ref') {
        const name = opts.defaults?.[String(cwd)];
        const stdout = name === undefined ? '' : `refs/remotes/origin/${name}\n`;
        return Result.ok({ stdout, stderr: '', exitCode: name === undefined ? 1 : 0 });
      }
      if (args[0] === 'show-ref') return Result.ok({ stdout: '', stderr: '', exitCode: 1 });
      if (args[0] === 'checkout') {
        checkouts.push([...args]);
        const exitCode = opts.failCheckout === true ? 128 : 0;
        return Result.ok({ stdout: '', stderr: exitCode === 0 ? '' : 'fatal: cannot lock ref', exitCode });
      }
      return Result.error(new StorageError({ subCode: 'io', message: `unexpected git ${args.join(' ')}` }));
    },
  };
  return { runner, checkouts };
};

const buildDeps = (
  interactive: InteractivePrompt,
  gitRunner: GitRunner = fakeGit({ [String(CWD)]: 'main' }).runner
): { readonly deps: ResolveBranchLeafDeps; readonly saves: SprintExecution[] } => {
  const saves: SprintExecution[] = [];
  const sprintExecutionRepo: Save<SprintExecution> = {
    async save(execution) {
      saves.push(execution);
      return Result.ok(undefined);
    },
  };
  return { deps: { gitRunner, sprintExecutionRepo, interactive, logger: noopLogger }, saves };
};

interface Asked {
  readonly question: string;
  readonly options: ReadonlyArray<Choice<unknown>>;
}

/** Answers with scripted results and records the question; the default answer is the preselected option. */
const scriptedInteractive = (
  opts: {
    readonly choice?: Result<string, DomainError>;
    readonly text?: Result<string, DomainError>;
  } = {}
): InteractivePrompt & { readonly asked: Asked[]; readonly textOpts: Array<AskTextOptions | undefined> } => {
  const asked: Asked[] = [];
  const textOpts: Array<AskTextOptions | undefined> = [];
  return {
    asked,
    textOpts,
    async askText(_prompt, askOpts) {
      textOpts.push(askOpts);
      return opts.text ?? Result.ok('feature/typed');
    },
    async askTextArea() {
      throw new Error('not used');
    },
    async askChoice<T>(question: string, options: ReadonlyArray<Choice<T>>) {
      asked.push({ question, options });
      return (opts.choice ?? Result.ok(options[0]?.value)) as unknown as Result<T, DomainError>;
    },
    async askMultiChoice() {
      throw new Error('not used');
    },
    async askConfirm() {
      throw new Error('not used');
    },
  };
};

const rowText = (option: Choice<unknown> | undefined): string => `${option?.label ?? ''} ${option?.description ?? ''}`;

describe('resolveBranchLeaf — the first-run question', () => {
  it('preselects a new, readable branch and checks it out', async () => {
    const interactive = scriptedInteractive();
    const git = fakeGit({ [String(CWD)]: 'main' });
    const { deps, saves } = buildDeps(interactive, git.runner);

    const result = await resolveBranchLeaf(deps, { cwds: [CWD] }).execute(firstRunCtx());

    expect(interactive.asked[0]?.question).toBe('Where should the work go?');
    expect(interactive.asked[0]?.options[0]?.label).toBe(`New branch ${RECOMMENDED} (recommended)`);
    expect(result.ok && result.value.ctx.expectedBranch).toBe(RECOMMENDED);
    expect(git.checkouts).toEqual([['checkout', '-b', RECOMMENDED]]);
    expect(saves.map((s) => s.branch)).toEqual([RECOMMENDED]);
  });

  it('warns that staying on the base branch rules out a pull request', async () => {
    const interactive = scriptedInteractive();
    await resolveBranchLeaf(buildDeps(interactive).deps, { cwds: [CWD] }).execute(firstRunCtx());

    const stay = rowText(interactive.asked[0]?.options[1]);
    expect(stay).toContain('Stay on main');
    expect(stay).toContain('commits land there');
    expect(stay).toContain('no pull request');
  });

  it("warns the same way for the remote's own default branch", async () => {
    const interactive = scriptedInteractive();
    const git = fakeGit({ [String(CWD)]: 'develop' }, { defaults: { [String(CWD)]: 'develop' } });
    await resolveBranchLeaf(buildDeps(interactive, git.runner).deps, { cwds: [CWD] }).execute(firstRunCtx());

    const stay = rowText(interactive.asked[0]?.options[1]);
    expect(stay).toContain('Stay on develop');
    expect(stay).toContain('no pull request');
  });

  it("does not mix up one repository's default branch with another's feature branch", async () => {
    const other = absolutePath('/tmp/other');
    const interactive = scriptedInteractive();
    const git = fakeGit(
      { [String(CWD)]: 'develop', [String(other)]: 'feature/x' },
      { defaults: { [String(CWD)]: 'main', [String(other)]: 'develop' } }
    );
    await resolveBranchLeaf(buildDeps(interactive, git.runner).deps, { cwds: [CWD, other] }).execute(firstRunCtx());

    expect(rowText(interactive.asked[0]?.options[1])).not.toContain('pull request');
  });

  it('does not rule out a pull request when a feature branch is checked out', async () => {
    const interactive = scriptedInteractive();
    const git = fakeGit({ [String(CWD)]: 'feature/x' });
    await resolveBranchLeaf(buildDeps(interactive, git.runner).deps, { cwds: [CWD] }).execute(firstRunCtx());

    const stay = rowText(interactive.asked[0]?.options[1]);
    expect(stay).toContain('Stay on feature/x');
    expect(stay).not.toContain('pull request');
  });

  it('names every branch when the repositories sit on different ones', async () => {
    const other = absolutePath('/tmp/other');
    const interactive = scriptedInteractive();
    const git = fakeGit({ [String(CWD)]: 'feature/x', [String(other)]: 'main' });
    await resolveBranchLeaf(buildDeps(interactive, git.runner).deps, { cwds: [CWD, other] }).execute(firstRunCtx());

    const stay = rowText(interactive.asked[0]?.options[1]);
    expect(stay).toContain('feature/x');
    expect(stay).toContain('main');
    expect(stay).toContain('no pull request is possible from main');
  });

  it('never presents a detached HEAD as a branch called HEAD', async () => {
    const interactive = scriptedInteractive();
    const git = fakeGit({ [String(CWD)]: 'HEAD' });
    await resolveBranchLeaf(buildDeps(interactive, git.runner).deps, { cwds: [CWD] }).execute(firstRunCtx());

    const stay = rowText(interactive.asked[0]?.options[1]);
    expect(stay).not.toContain('HEAD');
    expect(stay).toContain('no pull request');
  });

  it('holds the typed-name prompt with the reason until the name is usable', async () => {
    const interactive = scriptedInteractive({ choice: Result.ok('custom') });
    const result = await resolveBranchLeaf(buildDeps(interactive).deps, { cwds: [CWD] }).execute(firstRunCtx());

    const validate = interactive.textOpts[0]?.validate;
    expect(validate?.('my branch')).toContain('spaces');
    expect(validate?.(' feature/typed ')).toBeUndefined();
    expect(result.ok && result.value.ctx.expectedBranch).toBe('feature/typed');
  });

  it('does not take a base branch as the typed name', async () => {
    const interactive = scriptedInteractive({ choice: Result.ok('custom') });
    const git = fakeGit({ [String(CWD)]: 'feature/x' }, { defaults: { [String(CWD)]: 'develop' } });
    await resolveBranchLeaf(buildDeps(interactive, git.runner).deps, { cwds: [CWD] }).execute(firstRunCtx());

    const validate = interactive.textOpts[0]?.validate;
    for (const base of ['main', ' main ', 'master', 'develop']) expect(validate?.(base)).toContain('base branch');
    expect(validate?.('develop-login')).toBeUndefined();
  });

  it('stores nothing when git refuses the branch, so the next run asks again', async () => {
    const git = fakeGit({ [String(CWD)]: 'main' }, { failCheckout: true });
    const { deps, saves } = buildDeps(scriptedInteractive({ choice: Result.ok('custom') }), git.runner);

    const result = await resolveBranchLeaf(deps, { cwds: [CWD] }).execute(firstRunCtx());

    expect(result.ok).toBe(false);
    expect(saves).toHaveLength(0);
  });

  it('keeps a branch the sprint already stored, without asking', async () => {
    const interactive = scriptedInteractive();
    const { deps, saves } = buildDeps(interactive);
    const ctx = firstRunCtx();
    const stored = setExecutionBranch(createSprintExecution({ sprintId: sprint.id }), `ralphctl/${String(sprint.id)}`);

    const result = await resolveBranchLeaf(deps, { cwds: [CWD] }).execute({ ...ctx, execution: stored });

    expect(interactive.asked).toHaveLength(0);
    expect(saves).toHaveLength(0);
    expect(result.ok && result.value.ctx.expectedBranch).toBe(`ralphctl/${String(sprint.id)}`);
  });
});

describe('resolveBranchLeaf', () => {
  it('propagates the AbortError verbatim when the branch question is cancelled', async () => {
    const interactive = scriptedInteractive({
      choice: Result.error(new AbortError({ elementName: 'prompt', reason: 'esc' })),
    });
    const leaf = resolveBranchLeaf(buildDeps(interactive).deps, { cwds: [CWD] });

    const result = await leaf.execute(firstRunCtx());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.error).toBeInstanceOf(AbortError);
    expect(result.error.error.code).toBe(ErrorCode.Aborted);
  });

  it('propagates the AbortError verbatim when the custom-name prompt is cancelled', async () => {
    const interactive = scriptedInteractive({
      choice: Result.ok('custom'),
      text: Result.error(new AbortError({ elementName: 'prompt', reason: 'esc' })),
    });
    const leaf = resolveBranchLeaf(buildDeps(interactive).deps, { cwds: [CWD] });

    const result = await leaf.execute(firstRunCtx());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.error).toBeInstanceOf(AbortError);
    expect(result.error.error.code).toBe(ErrorCode.Aborted);
  });

  it('staying on the current branch succeeds with an empty branch and leaves expectedBranch unset', async () => {
    const interactive = scriptedInteractive({ choice: Result.ok('stay') });
    const leaf = resolveBranchLeaf(buildDeps(interactive).deps, { cwds: [CWD] });

    const result = await leaf.execute(firstRunCtx());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.ctx.expectedBranch).toBeUndefined();
    expect(result.value.ctx.execution?.branch).toBe('');
  });
});
