/**
 * What `launchCloseSprint` and `launchReview` ask before a runner exists. Closing is terminal, so it
 * keeps one confirm; a review starts straight away. The question about saving learnings belongs to
 * the end of both chains, so a scripted prompt with no answers left throws when a launcher asks it.
 */

import { describe, expect, it, vi } from 'vitest';
import { Result } from '@src/domain/result.ts';
import { AbortError } from '@src/domain/value/error/abort-error.ts';
import { launchCloseSprint } from '@src/application/ui/shared/launch/close-sprint.ts';
import { launchReview } from '@src/application/ui/shared/launch/review.ts';
import type { LaunchContext } from '@src/application/ui/shared/launch/context.ts';
import type { AskConfirmInput, InteractivePrompt } from '@src/business/interactive/prompt.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import type { AppStateSnapshot } from '@src/application/ui/shared/state-snapshot.ts';
import type { Runner } from '@src/application/chain/run/runner.ts';
import { IsoTimestamp } from '@src/domain/value/iso-timestamp.ts';
import { noopLogger } from '@tests/fixtures/noop-logger.ts';
import {
  makeReviewSprint,
  makeProject,
  makeRepository,
  absolutePath,
  FIXED_PROJECT_ID,
} from '@tests/fixtures/domain.ts';
import { DEFAULT_SETTINGS } from '@src/business/settings/defaults.ts';
import { NotFoundError } from '@src/domain/value/error/not-found-error.ts';
import type { SprintRepository } from '@src/domain/repository/sprint/sprint-repository.ts';
import type { AiProvider } from '@src/domain/entity/settings.ts';
import type * as DetectCliModule from '@src/integration/system/detect-cli.ts';
import { inMemorySprintRepo } from '@tests/fixtures/in-memory-repos.ts';

// The launchers PATH-check the AI CLI first; pin every provider as installed so CI (no CLIs) reaches the gate.
vi.mock('@src/integration/system/detect-cli.ts', async () => {
  const actual = await vi.importActual<typeof DetectCliModule>('@src/integration/system/detect-cli.ts');
  return {
    ...actual,
    detectInstalledProviders: async (): Promise<ReadonlySet<AiProvider>> =>
      new Set(['claude-code', 'github-copilot', 'openai-codex', 'opencode', 'xai-grok']) as ReadonlySet<AiProvider>,
  };
});

// ---------------------------------------------------------------------------
// Minimal fakes
// ---------------------------------------------------------------------------

/**
 * Build a scripted `InteractivePrompt` whose `askConfirm` cycles through the supplied
 * response factory list in order. Each entry is a zero-arg function so the caller can
 * return different `Result` shapes per call without closure mutation.
 */
const scriptedConfirm = (responses: ReadonlyArray<() => Result<boolean, DomainError>>): InteractivePrompt => {
  let i = 0;
  return {
    async askConfirm(input: AskConfirmInput): Promise<Result<boolean, DomainError>> {
      void input;
      const fn = responses[i++];
      if (fn === undefined) throw new Error('scriptedConfirm: no more responses scripted');
      return fn();
    },
    async askText(): Promise<never> {
      throw new Error('scriptedConfirm: askText not used in these tests');
    },
    async askTextArea(): Promise<never> {
      throw new Error('scriptedConfirm: askTextArea not used in these tests');
    },
    async askChoice(): Promise<never> {
      throw new Error('scriptedConfirm: askChoice not used in these tests');
    },
    async askMultiChoice(): Promise<never> {
      throw new Error('scriptedConfirm: askMultiChoice not used in these tests');
    },
  };
};

const abort = (): Result<boolean, DomainError> =>
  Result.error(new AbortError({ elementName: 'launch-questions-test', reason: 'user pressed Ctrl+C' }));
const yes = (): Result<boolean, DomainError> => Result.ok(true);
const no = (): Result<boolean, DomainError> => Result.ok(false);

/** Identity bridge — no event bus needed for launcher-unit tests. */
const identityBridge = <T>(runner: Runner<T>): Runner<T> => runner;

const FAKE_DATA_ROOT = absolutePath('/tmp/ralphctl-launch-questions-test/data');
const FAKE_LOCKS_ROOT = absolutePath('/tmp/ralphctl-launch-questions-test/state/locks');
const FAKE_MEMORY_ROOT = absolutePath('/tmp/ralphctl-launch-questions-test/data/memory');

const STUB_STORAGE = {
  dataRoot: FAKE_DATA_ROOT,
  locksRoot: FAKE_LOCKS_ROOT,
  memoryRoot: FAKE_MEMORY_ROOT,
  appRoot: absolutePath('/tmp/ralphctl-launch-questions-test'),
  configRoot: absolutePath('/tmp/ralphctl-launch-questions-test/config'),
  stateRoot: absolutePath('/tmp/ralphctl-launch-questions-test/state'),
  runsRoot: absolutePath('/tmp/ralphctl-launch-questions-test/data/runs'),
  operatorSkillsRoot: absolutePath('/tmp/ralphctl-launch-questions-test/skills'),
  operatorAgentDefinitionsRoot: absolutePath('/tmp/ralphctl-launch-questions-test/agents'),
};

/** No-op append — review and close-sprint both thread this port into the flow factory. */
const noopAppendFile = async (): Promise<Result<undefined, DomainError>> => Result.ok(undefined);

/** No-op write — resolveDistillComposition threads this into the distill sub-chain deps. */
const noopWriteFile = async (): Promise<Result<undefined, DomainError>> => Result.ok(undefined);

/** No-op interactive AI — resolveDistillComposition only references it; distill never runs. */
const stubInteractiveAiFor = () =>
  ({
    run: async () => Result.ok({ content: '' }),
  }) as never;

/**
 * Minimal `AppDeps` subset that the launchers and `resolveDistillComposition` consume.
 * Only the fields the launchers actually read are populated; the rest are cast `as never`
 * because typescript can't verify the partial shape but the launchers never touch them.
 */
const stubAppDeps = (sprintRepo: SprintRepository): LaunchContext['deps']['app'] =>
  ({
    sprintRepo,
    taskRepo: {
      async findBySprintId() {
        return Result.ok([]);
      },
      async findById() {
        return Result.error(new NotFoundError({ entity: 'task', id: 'missing' }));
      },
      async update() {
        return Result.ok(undefined);
      },
      async saveAll() {
        return Result.ok(undefined);
      },
    },
    clock: () => IsoTimestamp.now(),
    logger: noopLogger,
    appendFile: noopAppendFile,
    writeFile: noopWriteFile,
    interactiveAiFor: stubInteractiveAiFor,
    templateLoader: {} as never,
    eventBus: { publish: () => {}, subscribe: () => () => {} } as never,
    gitRunner: {} as never,
    shellScriptRunner: {} as never,
    fileLocker: {} as never,
    provider: {} as never,
    interactiveAi: {} as never,
    settingsRepo: {} as never,
    settings: DEFAULT_SETTINGS,
    probes: {} as never,
    projectRepo: {} as never,
    sprintExecutionRepo: {} as never,
    pullRequestCreator: {} as never,
    versionChecker: {} as never,
    skillsAdapter: {} as never,
    skillSource: {} as never,
    notificationDispatcher: { notify: async () => {} } as never,
    chainLogSink: () => ({ stop: async () => {}, flush: async () => {} }) as never,
  }) as never;

/** A project with one repository — required by `resolveDistillComposition`. */
const stubProject = makeProject({ id: FIXED_PROJECT_ID, repositories: [makeRepository()] });

/**
 * Build a minimal `AppStateSnapshot` for the close-sprint and review launchers.
 * `sprint` defaults to a ReviewSprint so both launchers pass the status guard.
 *
 * `omitSprint` / `omitProject`: when true, the optional fields are omitted entirely —
 * required for `exactOptionalPropertyTypes` compatibility (spreading `{ sprint: undefined }`
 * into a partial fails under that flag because `Sprint | undefined` ≠ `Sprint`).
 */
const makeSnapshot = (
  opts: { readonly omitSprint?: boolean; readonly omitProject?: boolean } = {}
): AppStateSnapshot => {
  const sprint = makeReviewSprint();
  const base = {
    tasks: [],
    triggerInputs: {
      hasProject: true,
      currentSprintStatus: 'review' as const,
      pendingTicketCount: 0,
      approvedTicketCount: 1,
      resumableTaskCount: 0,
    },
    projectCount: 1,
    sprintCount: 1,
    recentSprints: [] as const,
  };
  return {
    ...base,
    ...(opts.omitProject ? {} : { project: stubProject }),
    ...(opts.omitSprint ? {} : { sprint }),
  } as AppStateSnapshot;
};

const buildCtx = (interactive: InteractivePrompt, snapshot: AppStateSnapshot): LaunchContext => {
  const sprint = snapshot.sprint ?? makeReviewSprint();
  const sprintRepo = inMemorySprintRepo(sprint).repo;
  return {
    deps: {
      interactive,
      storage: STUB_STORAGE,
      app: stubAppDeps(sprintRepo),
      runInTerminal: async (fn) => fn(),
    },
    snapshot,
    extras: {},
    settings: DEFAULT_SETTINGS,
    provider: {} as never,
    interactiveAi: {} as never,
    skillsAdapter: {} as never,
    skillSource: {} as never,
    cwd: undefined,
    sessionId: () => 'r-test-session',
    bridge: identityBridge,
  };
};

describe('launchCloseSprint — launch questions', () => {
  it('asks only whether to close, then returns a runner', async () => {
    const result = await launchCloseSprint(buildCtx(scriptedConfirm([yes]), makeSnapshot()));

    expect(result.ok).toBe(true);
  });

  it('returns Cancelled when the close confirm is aborted', async () => {
    const result = await launchCloseSprint(buildCtx(scriptedConfirm([abort]), makeSnapshot()));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('Cancelled.');
  });

  it('returns Cancelled when the close confirm is declined', async () => {
    const result = await launchCloseSprint(buildCtx(scriptedConfirm([no]), makeSnapshot()));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('Cancelled.');
  });

  it('returns failure when no sprint is selected', async () => {
    const result = await launchCloseSprint(buildCtx(scriptedConfirm([]), makeSnapshot({ omitSprint: true })));

    expect(result.ok).toBe(false);
  });
});

describe('launchReview — launch questions', () => {
  it('asks nothing and returns a runner', async () => {
    const result = await launchReview(buildCtx(scriptedConfirm([]), makeSnapshot()));

    expect(result.ok).toBe(true);
  });

  it('returns failure when no sprint is selected', async () => {
    const result = await launchReview(buildCtx(scriptedConfirm([]), makeSnapshot({ omitSprint: true })));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('No sprint selected');
  });

  it('returns failure when no project is loaded', async () => {
    const result = await launchReview(buildCtx(scriptedConfirm([]), makeSnapshot({ omitProject: true })));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('No project loaded');
  });
});
