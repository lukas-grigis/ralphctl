import { describe, expect, it } from 'vitest';
import { Result } from '@src/domain/result.ts';
import {
  GIT_HOOK_TIMEOUT_MS,
  type GitRunner,
  type GitRunOptions,
  type GitRunResult,
} from '@src/integration/io/git-runner.ts';
import {
  createSprintExecution,
  setExecutionBranch,
  type SprintExecution,
} from '@src/domain/entity/sprint-execution.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import type { PullRequestCreator } from '@src/business/scm/pull-request-creator.ts';
import type { FindTasksBySprintId } from '@src/domain/repository/task/find-tasks-by-sprint-id.ts';
import type { SprintRepository } from '@src/domain/repository/sprint/sprint-repository.ts';
import { NotFoundError } from '@src/domain/value/error/not-found-error.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import { createInMemoryEventBus } from '@src/integration/observability/in-memory-event-bus.ts';
import { absolutePath, FIXED_LATER, makeActiveSprint, makeReviewSprint } from '@tests/fixtures/domain.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import { noopLogger } from '@tests/fixtures/noop-logger.ts';
import { createPushBranchLeaf } from '@src/application/flows/create-pr/leaves/push-branch-leaf.ts';
import { emptySkillSource, noopSkillsAdapter } from '@tests/fixtures/skills-fakes.ts';
import type { CreatePrDeps } from '@src/application/flows/create-pr/deps.ts';
import type { HeadlessAiProvider } from '@src/integration/ai/providers/_engine/headless-ai-provider.ts';
import type { TemplateLoader } from '@src/integration/ai/prompts/_engine/template-loader.ts';
import { generateBranchName } from '@src/integration/io/branch-name.ts';
import { inMemoryExecutionRepo } from '@tests/fixtures/in-memory-repos.ts';
import { lsRemoteDefault } from '@tests/fixtures/git-result.ts';

const CWD = absolutePath('/tmp/repo');
const BRANCH = 'ralphctl/sprint-x';
const REFSPEC = `refs/heads/${BRANCH}:refs/heads/${BRANCH}`;

// Records every `git <argv>` invocation; routes a per-test answer per argv prefix. Origin's default branch is `main`
// unless a test says otherwise.
const scriptedGitRunner = (
  answers: ReadonlyArray<{ args: readonly string[]; result: Result<GitRunResult, StorageError> }>
): { runner: GitRunner; calls: ReadonlyArray<readonly string[]> } => {
  const calls: Array<readonly string[]> = [];
  const runner: GitRunner = {
    async run(_cwd, args) {
      calls.push(args);
      const hit = answers.find((a) => a.args.every((tok, i) => args[i] === tok));
      if (!hit) {
        if (args[0] === 'ls-remote') return lsRemoteDefault('main');
        return Result.error(
          new StorageError({ subCode: 'io', message: `test: unexpected git invocation: git ${args.join(' ')}` })
        );
      }
      return hit.result;
    },
  };
  return { runner, calls };
};

const sprintRepoFor = (target: Sprint): SprintRepository =>
  ({
    async findById(id: SprintId) {
      if (id === target.id) return Result.ok(target);
      return Result.error(new NotFoundError({ entity: 'sprint', id: String(id) }));
    },
  }) as SprintRepository;

// Stub repos / creator we don't exercise in push-branch — they belong to the create-pr leaf.
const stubTaskRepo = (): FindTasksBySprintId => ({
  async findBySprintId() {
    return Result.ok([]);
  },
});
const stubPullRequestCreator: PullRequestCreator = async () => Result.ok({ url: 'unused', platform: 'github' });

// AI-step stubs — push-branch never reaches them, but CreatePrDeps requires them present.
const stubProvider: HeadlessAiProvider = {
  async generate() {
    return Result.error(new StorageError({ subCode: 'io', message: 'test: provider should not be called' }));
  },
};
const stubTemplateLoader: TemplateLoader = {
  async load() {
    return Result.error(new StorageError({ subCode: 'io', message: 'test: loader should not be called' }));
  },
};
const stubWriteFile: CreatePrDeps['writeFile'] = async () =>
  Result.error(new StorageError({ subCode: 'io', message: 'test: writeFile should not be called' }));

const stubCreatePrDeps = (overrides: {
  runner: GitRunner;
  eventBus?: ReturnType<typeof createInMemoryEventBus>;
  sprint?: Sprint;
  execution?: SprintExecution;
}): CreatePrDeps => ({
  sprintRepo: sprintRepoFor(overrides.sprint ?? sprint),
  sprintExecutionRepo: inMemoryExecutionRepo(overrides.execution ?? execution).repo,
  taskRepo: stubTaskRepo(),
  pullRequestCreator: stubPullRequestCreator,
  gitRunner: overrides.runner,
  eventBus: overrides.eventBus ?? createInMemoryEventBus(),
  clock: () => FIXED_LATER,
  provider: stubProvider,
  templateLoader: stubTemplateLoader,
  writeFile: stubWriteFile,
  logger: noopLogger,
  model: 'test-model',
  skillSource: emptySkillSource,
  skillsAdapter: noopSkillsAdapter,
});

const sprint = makeReviewSprint();
const execution = setExecutionBranch(createSprintExecution({ sprintId: sprint.id }), BRANCH);
const baseCtx = {
  input: {
    sprintId: sprint.id,
    cwd: CWD,
    sprintDir: absolutePath('/tmp/sprint-dir'),
    base: 'main',
    draft: false,
  },
};

describe('push-branch-leaf', () => {
  it('pushes the branch when the working tree matches the recorded sprint branch', async () => {
    const { runner, calls } = scriptedGitRunner([
      {
        args: ['rev-parse', '--abbrev-ref', 'HEAD'],
        result: Result.ok({ stdout: `${BRANCH}\n`, stderr: '', exitCode: 0 }),
      },
      { args: ['push', '-u', 'origin', REFSPEC], result: Result.ok({ stdout: '', stderr: '', exitCode: 0 }) },
    ]);
    const eventBus = createInMemoryEventBus();
    const messages: string[] = [];
    eventBus.subscribe((e) => {
      if (e.type === 'log') messages.push(e.message);
    });

    const leaf = createPushBranchLeaf(stubCreatePrDeps({ runner, eventBus }));

    const out = await leaf.execute(baseCtx);

    expect(out.ok).toBe(true);
    // Push happened, with -u origin.
    const pushCall = calls.find((c) => c[0] === 'push');
    expect(pushCall).toEqual(['push', '-u', 'origin', REFSPEC]);
    // Logs bracket the push.
    expect(messages.some((m) => m === `create-pr: pushing ${BRANCH} to origin`)).toBe(true);
    expect(messages.some((m) => m.includes(`${BRANCH} pushed`))).toBe(true);
  });

  it('refuses an ineligible (active) sprint before running any git command', async () => {
    const { runner, calls } = scriptedGitRunner([]);
    const active = makeActiveSprint();
    const leaf = createPushBranchLeaf(stubCreatePrDeps({ runner, sprint: active }));

    const out = await leaf.execute({ input: { ...baseCtx.input, sprintId: active.id } });

    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error.error.message).toContain("cannot create-pr on sprint in 'active' status");
    expect(calls).toHaveLength(0);
  });

  it('refuses to push when the working tree is on a different branch', async () => {
    const { runner, calls } = scriptedGitRunner([
      {
        args: ['rev-parse', '--abbrev-ref', 'HEAD'],
        result: Result.ok({ stdout: 'main\n', stderr: '', exitCode: 0 }),
      },
    ]);
    const leaf = createPushBranchLeaf(stubCreatePrDeps({ runner }));

    const out = await leaf.execute(baseCtx);

    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error.error.code).toBe('invalid-state');
    expect(out.error.error.message).toContain("checked out 'main'");
    expect(out.error.error.message).toContain(`sprint branch is '${BRANCH}'`);
    // No push was attempted.
    expect(calls.find((c) => c[0] === 'push')).toBeUndefined();
  });

  it('surfaces a StorageError with stderr when `git push` exits non-zero (e.g. diverged remote)', async () => {
    const { runner } = scriptedGitRunner([
      {
        args: ['rev-parse', '--abbrev-ref', 'HEAD'],
        result: Result.ok({ stdout: `${BRANCH}\n`, stderr: '', exitCode: 0 }),
      },
      {
        args: ['push', '-u', 'origin', REFSPEC],
        result: Result.ok({
          stdout: '',
          stderr: 'To origin\n ! [rejected]        ralphctl/sprint-x -> ralphctl/sprint-x (fetch first)\n',
          exitCode: 1,
        }),
      },
    ]);
    const leaf = createPushBranchLeaf(stubCreatePrDeps({ runner }));

    const out = await leaf.execute(baseCtx);

    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error.error).toBeInstanceOf(StorageError);
    expect(out.error.error.message).toContain('git push failed');
    expect(out.error.error.message).toContain('(fetch first)');
  });

  it('propagates a spawn-level StorageError when the git runner itself fails', async () => {
    const runner: GitRunner = {
      async run() {
        return Result.error(new StorageError({ subCode: 'io', message: 'failed to spawn git: ENOENT' }));
      },
    };
    const leaf = createPushBranchLeaf(stubCreatePrDeps({ runner }));

    const out = await leaf.execute(baseCtx);

    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error.error).toBeInstanceOf(StorageError);
    expect(out.error.error.message).toContain('failed to spawn git');
  });

  it('gives the push a hook-length budget and the chain abort signal', async () => {
    const seen: Array<GitRunOptions | undefined> = [];
    const runner: GitRunner = {
      async run(_cwd, args, opts) {
        if (args[0] === 'ls-remote') return lsRemoteDefault('main');
        if (args[0] === 'push') seen.push(opts);
        return Result.ok({ stdout: args[0] === 'rev-parse' ? `${BRANCH}\n` : '', stderr: '', exitCode: 0 });
      },
    };
    const controller = new AbortController();
    const leaf = createPushBranchLeaf(stubCreatePrDeps({ runner }));

    const out = await leaf.execute(baseCtx, controller.signal);

    expect(out.ok).toBe(true);
    expect(seen).toEqual([{ timeoutMs: GIT_HOOK_TIMEOUT_MS, signal: controller.signal }]);
  });

  it('names the credential-helper remedy only when the push failed for lack of credentials', async () => {
    const pushFailing = (stderr: string): GitRunner =>
      scriptedGitRunner([
        {
          args: ['rev-parse', '--abbrev-ref', 'HEAD'],
          result: Result.ok({ stdout: `${BRANCH}\n`, stderr: '', exitCode: 0 }),
        },
        { args: ['push', '-u', 'origin', REFSPEC], result: Result.ok({ stdout: '', stderr, exitCode: 128 }) },
      ]).runner;

    const auth = await createPushBranchLeaf(
      stubCreatePrDeps({
        runner: pushFailing("fatal: could not read Username for 'https://github.com': terminal prompts disabled\n"),
      })
    ).execute(baseCtx);
    const other = await createPushBranchLeaf(
      stubCreatePrDeps({ runner: pushFailing('fatal: unable to access remote: Could not resolve host\n') })
    ).execute(baseCtx);

    expect(!auth.ok && auth.error.error.message).toContain('credential helper');
    expect(!other.ok && other.error.error.message).not.toContain('credential helper');
  });

  it("tells an SSH key rejection from a hook's own 'permission denied'", async () => {
    const pushFailing = (stderr: string): GitRunner =>
      scriptedGitRunner([
        {
          args: ['rev-parse', '--abbrev-ref', 'HEAD'],
          result: Result.ok({ stdout: `${BRANCH}\n`, stderr: '', exitCode: 0 }),
        },
        { args: ['push', '-u', 'origin', REFSPEC], result: Result.ok({ stdout: '', stderr, exitCode: 1 }) },
      ]).runner;
    const messageFor = async (stderr: string): Promise<string> => {
      const out = await createPushBranchLeaf(stubCreatePrDeps({ runner: pushFailing(stderr) })).execute(baseCtx);
      return out.ok ? '' : out.error.error.message;
    };

    expect(
      await messageFor('git@github.com: Permission denied (publickey).\nfatal: Could not read from remote')
    ).toContain('credential helper');
    expect(await messageFor('git@host: Permission denied (gssapi-keyex,publickey,password).\n')).toContain(
      'credential helper'
    );
    expect(
      await messageFor('.husky/pre-push: line 4: ./scripts/lint: Permission denied\nerror: failed to push')
    ).not.toContain('credential helper');
    expect(await messageFor('error: Permission denied (os error 13)\nerror: failed to push some refs')).not.toContain(
      'credential helper'
    );
  });
});

describe('push-branch-leaf — a sprint that stayed on the current branch', () => {
  const stayed = setExecutionBranch(createSprintExecution({ sprintId: sprint.id }), '');
  const gitOn = (branch: string): ReturnType<typeof scriptedGitRunner> =>
    scriptedGitRunner([
      { args: ['rev-parse'], result: Result.ok({ stdout: `${branch}\n`, stderr: '', exitCode: 0 }) },
      { args: ['push'], result: Result.ok({ stdout: '', stderr: '', exitCode: 0 }) },
    ]);

  it('pushes the checked-out branch and hands it to the later steps', async () => {
    const { runner, calls } = gitOn('feature/x');
    const out = await createPushBranchLeaf(stubCreatePrDeps({ runner, execution: stayed })).execute(baseCtx);

    expect(calls.find((c) => c[0] === 'push')).toEqual([
      'push',
      '-u',
      'origin',
      'refs/heads/feature/x:refs/heads/feature/x',
    ]);
    expect(out.ok && out.value.ctx.headBranch).toBe('feature/x');
  });

  it('refuses the base branch before any push, with a command that fixes it', async () => {
    const { runner, calls } = gitOn('main');
    const out = await createPushBranchLeaf(stubCreatePrDeps({ runner, execution: stayed })).execute(baseCtx);

    expect(calls.find((c) => c[0] === 'push')).toBeUndefined();
    const message = out.ok ? '' : out.error.error.message;
    expect(message).toContain('on main');
    expect(message).toContain(`git switch -c ${generateBranchName(String(sprint.slug), String(sprint.id))}`);
    expect(message).toContain(String(CWD));
  });

  it("refuses origin's default branch even when the caller asked for another base", async () => {
    const { runner, calls } = scriptedGitRunner([
      { args: ['rev-parse'], result: Result.ok({ stdout: 'trunk\n', stderr: '', exitCode: 0 }) },
      { args: ['ls-remote'], result: lsRemoteDefault('trunk') },
    ]);
    const out = await createPushBranchLeaf(stubCreatePrDeps({ runner, execution: stayed })).execute(baseCtx);

    expect(calls.find((c) => c[0] === 'push')).toBeUndefined();
    expect(!out.ok && out.error.error.message).toContain('on trunk');
  });

  it('judges the base branch the caller asked for, not a fixed one', async () => {
    const { runner } = gitOn('develop');
    const leaf = createPushBranchLeaf(stubCreatePrDeps({ runner, execution: stayed }));

    expect((await leaf.execute(baseCtx)).ok).toBe(true);
    expect((await leaf.execute({ input: { ...baseCtx.input, base: 'develop' } })).ok).toBe(false);
  });

  it('refuses a detached HEAD instead of pushing a ref called HEAD', async () => {
    const { runner, calls } = gitOn('HEAD');
    const out = await createPushBranchLeaf(stubCreatePrDeps({ runner, execution: stayed })).execute(baseCtx);

    expect(calls.find((c) => c[0] === 'push')).toBeUndefined();
    expect(!out.ok && out.error.error.message).toContain('git switch -c');
  });
});
