/**
 * CreatePrView — provider-rebuild + PATH-gate regression cover.
 *
 * Two fixes guarded here:
 *  - The AI step must rebuild its provider from the `ai.createPr` settings row, NOT reuse the
 *    wire-time `deps.provider` (seeded from the `implement` row). In a mixed-provider config
 *    the latter handed the createPr *model* string to the implement *provider's* CLI.
 *  - The view must PATH-gate the AI step before firing so a missing CLI binary surfaces the
 *    actionable "binary not found" message instead of an opaque mid-run spawn failure.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Result } from '@src/domain/result.ts';
import type * as ProviderFactoryModule from '@src/application/bootstrap/provider-factory.ts';
import type * as DetectCliModule from '@src/integration/system/detect-cli.ts';
import type * as StorageModule from '@src/integration/persistence/storage.ts';
import type { AiProvider } from '@src/domain/entity/settings.ts';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import type { Project } from '@src/domain/entity/project.ts';
import type { SprintExecution } from '@src/domain/entity/sprint-execution.ts';
import {
  createSprintExecution,
  recordExecutionPullRequestUrl,
  setExecutionBranch,
} from '@src/domain/entity/sprint-execution.ts';
import type { HeadlessAiProvider } from '@src/integration/ai/providers/_engine/headless-ai-provider.ts';
import { DEFAULT_SETTINGS, defaultAiSettingsForProvider } from '@src/business/settings/defaults.ts';
import { NotFoundError } from '@src/domain/value/error/not-found-error.ts';
import { DOWN, ENTER, tick } from '@tests/integration/application/ui/tui/_keys.ts';
import { waitForPredicate } from '@tests/integration/application/ui/tui/_wait.ts';
import { renderView, waitForViewReady } from '@tests/integration/application/ui/tui/_harness.tsx';
import {
  absolutePath,
  makeProject as makeProjectWith,
  makeRepository,
  makeReviewSprint,
  makeTodoTask,
  repositoryId,
} from '@tests/fixtures/domain.ts';
import { lsRemoteDefault, okGit } from '@tests/fixtures/git-result.ts';
import { createOriginRepo } from '@tests/fixtures/origin-repo.ts';
import { createGitRunner } from '@src/integration/io/git-runner.ts';
import { emptySkillSource } from '@tests/fixtures/skills-fakes.ts';
import type { ProjectId } from '@src/domain/value/id/project-id.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';

// Capture every createAiProvider call so the test can assert the AI step rebuilt from the
// createPr row. A no-op provider is returned — the flow's PR-create leaf is stubbed below so
// the generate leaf's provider is never actually .generate()'d in the happy path either (the
// PR creator records the call before the spawn matters for these assertions).
const factoryRef = vi.hoisted(() => ({
  calls: [] as Array<{ readonly flow?: string }>,
}));
const detectRef = vi.hoisted(() => ({ installed: new Set<AiProvider>() }));
// Optional gate on `resolveSprintDir` so a test can hold the view inside its pre-flight guards.
const sprintDirRef = vi.hoisted(() => ({ pending: undefined as Promise<string> | undefined }));

vi.mock('@src/application/bootstrap/provider-factory.ts', async () => {
  const actual = await vi.importActual<typeof ProviderFactoryModule>('@src/application/bootstrap/provider-factory.ts');
  const noopProvider: HeadlessAiProvider = {
    async generate() {
      // Never reached in these tests — the PR creator returns before the spawn output matters,
      // and the assertions key off the factory call, not a real spawn.
      return Result.ok({ signalsFile: absolutePath('/tmp/signals.json'), exitCode: 0 });
    },
  };
  return {
    ...actual,
    createAiProvider: (deps: { readonly flow?: string }) => {
      factoryRef.calls.push(deps.flow !== undefined ? { flow: deps.flow } : {});
      return noopProvider;
    },
  };
});

vi.mock('@src/integration/system/detect-cli.ts', async () => {
  const actual = await vi.importActual<typeof DetectCliModule>('@src/integration/system/detect-cli.ts');
  return {
    ...actual,
    detectInstalledProviders: async (): Promise<ReadonlySet<AiProvider>> =>
      new Set(detectRef.installed) as ReadonlySet<AiProvider>,
  };
});

// `resolveSprintDir` scans the real `<dataRoot>/sprints/` on disk. This view test stubs the repos and
// never materialises a sprint dir, so on a clean checkout the scan returns undefined and the view bails
// before the provider rebuild + PATH gate under test (it only passed locally when a stale
// /tmp/data/sprints/s-1 happened to linger — CI's fresh tree exposed it). Stub the resolver to a fixed
// path so this test isolates the view's provider/PATH logic; the id-prefix resolver itself is covered in
// tests/integration/persistence/storage.test.ts.
vi.mock('@src/integration/persistence/storage.ts', async () => {
  const actual = await vi.importActual<typeof StorageModule>('@src/integration/persistence/storage.ts');
  return {
    ...actual,
    resolveSprintDir: async (): Promise<string> => sprintDirRef.pending ?? '/tmp/data/sprints/s-1',
  };
});

// Imported AFTER the mocks above so the view picks up the mocked factory.
const { CreatePrView } = await import('@src/application/ui/tui/views/create-pr-view.tsx');

const PROJECT_ID = 'p-1' as ProjectId;
const SPRINT_ID = 's-1' as SprintId;

const makeProject = (): Project =>
  ({
    id: PROJECT_ID,
    displayName: 'Mainline',
    repositories: [{ id: 'r-1', name: 'main-repo', path: absolutePath('/tmp/repo') }],
  }) as unknown as Project;

const makeExecution = (branch: string | null): SprintExecution => {
  const base = createSprintExecution({ sprintId: SPRINT_ID });
  return branch === null ? base : setExecutionBranch(base, branch);
};

const makeDeps = (overrides: Partial<AppDeps> = {}): AppDeps =>
  ({
    settings: DEFAULT_SETTINGS,
    projectRepo: {
      async findById() {
        return Result.ok(makeProject());
      },
    },
    sprintExecutionRepo: {
      async findById() {
        return Result.ok(makeExecution('feature/x'));
      },
      async save() {
        return Result.ok(undefined);
      },
    },
    storage: { dataRoot: absolutePath('/tmp/data'), operatorSkillsRoot: absolutePath('/tmp/data/skills') },
    skillSource: emptySkillSource,
    eventBus: {
      publish() {},
      subscribe() {
        return () => {};
      },
    },
    clock: () => '2026-06-03T00:00:00.000Z',
    // Stub everything the create-pr flow leaves touch so a `return`-pressed run resolves
    // without real I/O. The PR creator returns a URL immediately. The sprint is in `review`
    // status (the create-pr leaf's allow-list) so the chain runs to completion.
    sprintRepo: {
      async findById() {
        return Result.ok(makeReviewSprint());
      },
    },
    taskRepo: {
      async findBySprintId() {
        return Result.ok([]);
      },
    },
    pullRequestCreator: async () => Result.ok({ url: 'https://x/pr/1', platform: 'github' }),
    gitRunner: {
      async run(_cwd: unknown, args: readonly string[]) {
        if (args[0] === 'rev-parse') return Result.ok({ stdout: 'feature/x\n', stderr: '', exitCode: 0 });
        if (args[0] === 'ls-remote') return lsRemoteDefault('main');
        return Result.ok({ stdout: '', stderr: '', exitCode: 0 });
      },
    },
    templateLoader: {
      async load() {
        return Result.ok('tmpl');
      },
    },
    writeFile: async () => Result.ok(undefined),
    logger: {
      named() {
        return this;
      },
      info() {},
      warn() {},
      error() {},
      debug() {},
    },
    // Wire-time seed keyed on implement — the view MUST NOT use this for the AI step.
    provider: {
      async generate() {
        return Result.error(new NotFoundError({ entity: 'x', id: 'y' }));
      },
    },
    ...overrides,
  }) as unknown as AppDeps;

describe('CreatePrView — provider rebuild + PATH gate', () => {
  beforeEach(() => {
    factoryRef.calls = [];
    detectRef.installed = new Set(['claude-code', 'github-copilot', 'openai-codex']);
  });
  afterEach(() => {
    sprintDirRef.pending = undefined;
    vi.clearAllMocks();
  });

  it('rebuilds the AI provider from the createPr settings row (not the implement-seeded deps.provider)', async () => {
    // Mixed config: createPr on github-copilot. The factory must be invoked with flow:createPr.
    const settings = {
      ...DEFAULT_SETTINGS,
      ai: { ...DEFAULT_SETTINGS.ai, createPr: defaultAiSettingsForProvider('github-copilot').createPr },
    };
    const deps = makeDeps({ settings });
    const { result } = renderView(<CreatePrView />, {
      deps,
      initial: { id: 'create-pr' },
      selection: { projectId: PROJECT_ID, sprintId: SPRINT_ID },
    });
    await waitForViewReady(result, (f) => f.includes('Confirm'));

    result.stdin.write(ENTER);
    await waitForPredicate(() => factoryRef.calls.map((c) => c.flow).includes('createPr'));

    expect(factoryRef.calls.map((c) => c.flow)).toContain('createPr');
  });

  it('fires the PATH gate when the createPr provider CLI is not installed', async () => {
    detectRef.installed = new Set(['claude-code']); // copilot missing
    const settings = {
      ...DEFAULT_SETTINGS,
      ai: { ...DEFAULT_SETTINGS.ai, createPr: defaultAiSettingsForProvider('github-copilot').createPr },
    };
    const deps = makeDeps({ settings });
    const { result } = renderView(<CreatePrView />, {
      deps,
      initial: { id: 'create-pr' },
      selection: { projectId: PROJECT_ID, sprintId: SPRINT_ID },
    });
    await waitForViewReady(result, (f) => f.includes('Confirm'));

    result.stdin.write(ENTER);
    await waitForPredicate(() => (result.lastFrame() ?? '').includes('copilot'));

    const frame = result.lastFrame() ?? '';
    // The gate's actionable message names the binary + the settings key — surfaced as the
    // view's error state, not an opaque spawn failure.
    expect(frame).toContain('copilot');
    expect(frame).toContain('ai.createPr.provider');
    // The gate fired BEFORE the provider was built — no factory call when the binary is absent.
    expect(factoryRef.calls).toHaveLength(0);
  });

  it('ignores a second Enter while the pre-flight guards are still pending (one PR, not two)', async () => {
    let releaseSprintDir: (dir: string) => void = () => {};
    sprintDirRef.pending = new Promise<string>((resolve) => {
      releaseSprintDir = resolve;
    });
    const pullRequestCreator = vi.fn(async () => Result.ok({ url: 'https://x/pr/1', platform: 'github' }));
    const deps = makeDeps({ pullRequestCreator } as unknown as Partial<AppDeps>);
    const { result } = renderView(<CreatePrView />, {
      deps,
      initial: { id: 'create-pr' },
      selection: { projectId: PROJECT_ID, sprintId: SPRINT_ID },
    });
    await waitForViewReady(result, (f) => f.includes('Confirm'));

    result.stdin.write(ENTER);
    await tick(40);
    result.stdin.write(ENTER);
    await tick(40);
    releaseSprintDir('/tmp/data/sprints/s-1');
    await waitForPredicate(() => (result.lastFrame() ?? '').includes('https://x/pr/1'));
    await tick(40);

    expect(pullRequestCreator).toHaveBeenCalledTimes(1);
  });

  it('does not PATH-gate when AI authoring is toggled off, even with no provider CLI installed', async () => {
    detectRef.installed = new Set(); // nothing installed — proves the gate is skipped for useAi=false
    const deps = makeDeps();
    const { result } = renderView(<CreatePrView />, {
      deps,
      initial: { id: 'create-pr' },
      selection: { projectId: PROJECT_ID, sprintId: SPRINT_ID },
    });
    await waitForViewReady(result, (f) => f.includes('Confirm'));

    // Toggle AI off, then run.
    result.stdin.write('a');
    await tick(40);
    result.stdin.write(ENTER);
    await tick(120);

    // The PATH gate did NOT fire — the template path spawns no AI even with nothing installed.
    const frame = result.lastFrame() ?? '';
    expect(frame).not.toContain('not on PATH');
    // Any provider the view did construct is keyed on the createPr row — never the
    // implement-seeded wire-time provider.
    expect(factoryRef.calls.every((c) => c.flow === 'createPr')).toBe(true);
  });
});

describe('CreatePrView — a sprint that stayed on the current branch', () => {
  const stayedOn = (head: { branch: string }, over: Partial<AppDeps> = {}): AppDeps =>
    makeDeps({
      sprintExecutionRepo: {
        async findById() {
          return Result.ok(makeExecution(''));
        },
        async save() {
          return Result.ok(undefined);
        },
      },
      gitRunner: {
        async run(_cwd: unknown, args: readonly string[]) {
          if (args[0] === 'ls-remote') return lsRemoteDefault('main');
          return Result.ok({ stdout: args[0] === 'rev-parse' ? `${head.branch}\n` : '', stderr: '', exitCode: 0 });
        },
      },
      ...over,
    } as unknown as Partial<AppDeps>);

  const mount = (deps: AppDeps): ReturnType<typeof renderView>['result'] =>
    renderView(<CreatePrView />, {
      deps,
      initial: { id: 'create-pr' },
      selection: { projectId: PROJECT_ID, sprintId: SPRINT_ID },
    }).result;

  it('offers esc back once in the footer', async () => {
    const result = mount(stayedOn({ branch: 'feature/mine' }));
    await waitForViewReady(result, (f) => f.includes('Confirm') && f.includes('esc back'));

    expect((result.lastFrame() ?? '').split('esc back')).toHaveLength(2);
  });

  it('names the checked-out branch on the confirm card', async () => {
    const result = mount(stayedOn({ branch: 'feature/mine' }));
    await waitForViewReady(result, (f) => f.includes('Confirm'));

    expect(result.lastFrame() ?? '').toContain('feature/mine');
  });

  it('refuses the base branch before the confirm card, then picks up the new branch on r', async () => {
    const head = { branch: 'main' };
    const result = mount(stayedOn(head));
    await waitForViewReady(result, (f) => f.includes('Cannot open PR'));

    const refused = result.lastFrame() ?? '';
    expect(refused).toContain('git switch -c');
    expect(refused).not.toContain('Confirm');

    head.branch = 'feature/rescued';
    result.stdin.write('r');
    await waitForPredicate(() => (result.lastFrame() ?? '').includes('feature/rescued'));
    expect(result.lastFrame() ?? '').toContain('Confirm');
  });
});

describe('CreatePrView — which repository and which base', () => {
  const API = makeRepository({
    id: repositoryId('01900000-0000-7000-8000-0000000000a1'),
    slug: 'api',
    name: 'api',
    path: '/tmp/repos/api',
  });
  const WEB = makeRepository({
    id: repositoryId('01900000-0000-7000-8000-0000000000a2'),
    slug: 'web',
    name: 'web',
    path: '/tmp/repos/web',
  });

  interface Recorded {
    readonly pushedFrom: string[];
    readonly opened: Array<{ readonly cwd: unknown; readonly branch: string; readonly base: string }>;
  }

  /** `api` sits on somebody else's branch, `web` on the sprint's; origin's default is `trunk` in both. */
  const twoRepos = (touched: ReadonlyArray<typeof API>): { readonly deps: AppDeps; readonly seen: Recorded } => {
    const seen: Recorded = { pushedFrom: [], opened: [] };
    const deps = makeDeps({
      projectRepo: { findById: async () => Result.ok(makeProjectWith({ repositories: [API, WEB] })) },
      taskRepo: {
        findBySprintId: async () => Result.ok(touched.map((r) => makeTodoTask({ repositoryId: r.id }))),
      },
      sprintExecutionRepo: {
        findById: async () => Result.ok(makeExecution('')),
        save: async () => Result.ok(undefined),
      },
      gitRunner: {
        async run(cwd: unknown, args: readonly string[]) {
          if (args[0] === 'rev-parse') return okGit(cwd === API.path ? 'someone-elses-wip\n' : 'feature/greeting\n');
          if (args[0] === 'ls-remote') return lsRemoteDefault('trunk');
          if (args[0] === 'push') seen.pushedFrom.push(String(cwd));
          return okGit('');
        },
      },
      pullRequestCreator: async (input: Recorded['opened'][number]) => {
        seen.opened.push(input);
        return Result.ok({ url: 'https://x/pr/1', platform: 'github' });
      },
    } as unknown as Partial<AppDeps>);
    return { deps, seen };
  };

  const mount = (deps: AppDeps): ReturnType<typeof renderView>['result'] =>
    renderView(<CreatePrView />, {
      deps,
      initial: { id: 'create-pr' },
      selection: { projectId: PROJECT_ID, sprintId: SPRINT_ID },
    }).result;

  it('uses the repository the tasks are in, names it, and targets the default branch of its remote', async () => {
    const { deps, seen } = twoRepos([WEB]);
    const result = mount(deps);
    await waitForViewReady(result, (f) => f.includes('Confirm'));

    const card = result.lastFrame() ?? '';
    expect(card).toContain('web');
    expect(card).toContain('/tmp/repos/web');
    expect(card).toContain('feature/greeting');
    expect(card).toContain('base trunk');
    expect(card).not.toContain('someone-elses-wip');

    result.stdin.write('a');
    await tick(40);
    result.stdin.write(ENTER);
    await waitForPredicate(() => (result.lastFrame() ?? '').includes('https://x/pr/1'));
    expect(seen.pushedFrom).toEqual(['/tmp/repos/web']);
    expect(seen.opened).toEqual([
      expect.objectContaining({ cwd: WEB.path, branch: 'feature/greeting', base: 'trunk' }),
    ]);
  });

  it('asks which repository when the sprint worked in several, and opens nothing until then', async () => {
    const { deps, seen } = twoRepos([API, WEB]);
    const result = mount(deps);
    await waitForViewReady(result, (f) => f.includes('Which repository?'));

    const question = result.lastFrame() ?? '';
    expect(question).toContain('api');
    expect(question).toContain('web');
    expect(question).not.toContain('Confirm');

    result.stdin.write(DOWN);
    await tick(40);
    result.stdin.write(ENTER);
    await waitForPredicate(() => (result.lastFrame() ?? '').includes('Confirm'));
    expect(result.lastFrame() ?? '').toContain('/tmp/repos/web');
    expect(seen.pushedFrom).toHaveLength(0);
  });

  it('shows the pull request the sprint already has and says a push updates it', async () => {
    const { deps } = twoRepos([WEB]);
    const url = 'https://github.com/o/r/pull/7';
    const recorded = recordExecutionPullRequestUrl(makeExecution(''), url);
    if (!recorded.ok) throw recorded.error;
    const result = mount({
      ...deps,
      sprintExecutionRepo: { ...deps.sprintExecutionRepo, findById: async () => Result.ok(recorded.value) },
    });
    await waitForViewReady(result, (f) => f.includes('Confirm'));

    const card = result.lastFrame() ?? '';
    expect(card).toContain(url);
    expect(card).toContain('A new push to its branch updates it');
    expect(card).toContain('open another PR');
  });

  it('says nothing about an existing pull request when there is none', async () => {
    const result = mount(twoRepos([WEB]).deps);
    await waitForViewReady(result, (f) => f.includes('Confirm'));

    expect(result.lastFrame() ?? '').not.toContain('already has');
    expect(result.lastFrame() ?? '').not.toContain('another PR');
  });

  it('asks again after r, so a refused repository is no dead end', async () => {
    const { deps } = twoRepos([API, WEB]);
    const result = mount({
      ...deps,
      gitRunner: {
        run: async (_cwd: unknown, args: readonly string[]) =>
          args[0] === 'ls-remote' ? lsRemoteDefault('trunk') : okGit('trunk\n'),
      },
    } as unknown as AppDeps);
    await waitForViewReady(result, (f) => f.includes('Which repository?'));

    result.stdin.write(ENTER);
    await waitForPredicate(() => (result.lastFrame() ?? '').includes('Cannot open PR'));
    result.stdin.write('r');
    await waitForPredicate(() => (result.lastFrame() ?? '').includes('Which repository?'));
  });

  it.each([
    ['stayed on it', ''],
    ['was typed as it', 'develop'],
  ])('refuses a real trunk called develop when the sprint %s', async (_how, stored) => {
    const repo = await createOriginRepo('develop');
    try {
      repo.commit('ai work');
      const result = mount(
        makeDeps({
          projectRepo: {
            findById: async () =>
              Result.ok(makeProjectWith({ repositories: [makeRepository({ path: String(repo.cwd) })] })),
          },
          sprintExecutionRepo: { findById: async () => Result.ok(makeExecution(stored)) },
          gitRunner: createGitRunner(),
        } as unknown as Partial<AppDeps>)
      );
      await waitForViewReady(result, (f) => f.includes('Cannot open PR'));

      result.stdin.write(ENTER);
      await tick(80);
      expect(result.lastFrame() ?? '').toContain('git switch -c');
      expect(repo.originLog('develop')).toEqual(['seed']);
    } finally {
      await repo.cleanup();
    }
  });
});
