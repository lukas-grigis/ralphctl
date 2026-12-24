/**
 * Create-pull-request view — opens a PR / MR for the selected sprint's branch via the
 * configured platform CLI (`gh` / `glab`). Unlike the export-* views, this has an
 * external side effect (creates an upstream PR), so the view shows a one-line confirm
 * prompt before firing — pressing the view by mistake doesn't ship an unwanted PR.
 *
 * Defaults: base = the default branch of `origin`, draft = false, AI authoring = on. Press `a`
 * on the idle screen to toggle AI authoring off (the template-derived title + body wins instead).
 * A sprint that worked in several repositories is asked which one the PR is for.
 * Users who need other options run the `ralphctl create-pr` CLI command directly.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { ViewShell } from '@src/application/ui/tui/components/view-shell.tsx';
import { Spinner } from '@src/application/ui/tui/components/spinner.tsx';
import { Card } from '@src/application/ui/tui/components/card.tsx';
import { WindowedList } from '@src/application/ui/tui/components/windowed-list.tsx';
import { useDeps } from '@src/application/ui/tui/runtime/deps-context.tsx';
import { useSelection } from '@src/application/ui/tui/runtime/selection-context.tsx';
import { useOverlayState } from '@src/application/ui/tui/runtime/ui-state-context.tsx';
import { useBreakpoint } from '@src/application/ui/tui/runtime/use-breakpoint.ts';
import { useViewHints } from '@src/application/ui/tui/runtime/use-view-hints.tsx';
import { HelpOverlay } from '@src/application/ui/tui/components/help-overlay.tsx';
import { glyphs, inkColors, listCapacity, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import { createCreatePrFlow } from '@src/application/flows/create-pr/flow.ts';
import { resolveEffort } from '@src/business/settings/resolve-effort.ts';
import { createAiProvider } from '@src/application/bootstrap/provider-factory.ts';
import { createSkillsAdapter } from '@src/integration/ai/skills/adapter-factory.ts';
import { buildComposedSkillSource } from '@src/application/ui/shared/launcher.ts';
import { checkCli } from '@src/application/ui/shared/launch/check-cli.ts';
import { type CreatePrPrep, prepareCreatePr } from '@src/application/ui/shared/launch/create-pr-prep.ts';
import { resolveSprintDir } from '@src/integration/persistence/storage.ts';
import { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import type { Repository } from '@src/domain/entity/repository.ts';
import { Result } from '@src/domain/result.ts';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import type { RepositoryId } from '@src/domain/value/id/repository-id.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';

const DEFAULT_DRAFT = false;

type PrepState = { readonly kind: 'loading' } | CreatePrPrep;
type ReadyPrep = Extract<CreatePrPrep, { readonly kind: 'ready' }>;

type RunState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running' }
  | { readonly kind: 'done'; readonly url: string }
  | { readonly kind: 'error'; readonly message: string };

interface PrepApi {
  readonly prep: PrepState;
  readonly chooseRepository: (repository: Repository) => void;
  readonly recheck: () => void;
}

const usePrep = (deps: AppDeps): PrepApi => {
  const { projectId, sprintId } = useSelection();
  const [prep, setPrep] = useState<PrepState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [repositoryId, setRepositoryId] = useState<RepositoryId | undefined>(undefined);

  // Resolve the repository, head branch and base up front, so the confirm card can show concrete
  // values rather than spinning twice.
  useEffect(() => {
    // Guard the setPrep write behind a `cancelled` flag: if the selection changes (a new load
    // starts) or the view unmounts while `prepareCreatePr`'s awaits are in flight, the stale
    // run must not write state — matches the cancelled-flag idiom used across the other async
    // views. `prepareCreatePr` itself runs to natural completion; only the state write is gated.
    let cancelled = false;
    void prepareCreatePr(deps, { projectId, sprintId, repositoryId }).then((next) => {
      if (!cancelled) setPrep(next);
    });
    return () => {
      cancelled = true;
    };
  }, [deps, projectId, sprintId, repositoryId, attempt]);

  const chooseRepository = (repository: Repository): void => {
    setPrep({ kind: 'loading' });
    setRepositoryId(repository.id);
  };

  const recheck = (): void => {
    setPrep({ kind: 'loading' });
    setRepositoryId(undefined);
    setAttempt((n) => n + 1);
  };

  return { prep, chooseRepository, recheck };
};

export const CreatePrView = (): React.JSX.Element => {
  const deps = useDeps();
  const ui = useOverlayState();
  const { prep, chooseRepository, recheck } = usePrep(deps);
  const [run, setRun] = useState<RunState>({ kind: 'idle' });
  const [useAi, setUseAi] = useState<boolean>(true);
  const canOpen = prep.kind === 'ready' && run.kind === 'idle';
  const hasPullRequest = prep.kind === 'ready' && prep.pullRequestUrl !== undefined;
  const choosing = prep.kind === 'choose-repository';
  useViewHints([
    { keys: '↑/↓', label: 'move', enabledWhen: choosing },
    { keys: '↵', label: 'choose', enabledWhen: choosing },
    { keys: '↵', label: hasPullRequest ? 'open another PR' : 'open PR', enabledWhen: canOpen },
    { keys: 'a', label: 'toggle AI', enabledWhen: canOpen },
    { keys: 'r', label: 'retry', enabledWhen: prep.kind === 'error' || run.kind === 'error' },
  ]);

  const runCreate = useCallback(
    async (ready: ReadyPrep): Promise<void> => {
      // Flip to running before any await so a second Enter (or `a`) during the pre-flight guards is disabled.
      setRun({ kind: 'running' });
      const sprintDir = await resolveSprintDirForPr(deps, ready.sprintId, useAi);
      if (!sprintDir.ok) {
        setRun(sprintDir.error);
        return;
      }
      setRun(
        await executeCreatePrFlow({
          deps,
          ready,
          sprintDir: sprintDir.value,
          useAi,
        })
      );
    },
    [deps, useAi]
  );

  useInput((input, key) => {
    if (ui.modalOpen) return;
    if (key.return && prep.kind === 'ready' && run.kind === 'idle') {
      void runCreate(prep);
      return;
    }
    if (input === 'a' && canOpen) {
      setUseAi((prev) => !prev);
      return;
    }
    if (input === 'r' && (prep.kind === 'error' || run.kind === 'error')) {
      // Back to the confirm card (re-enabling the `a` toggle) rather than re-firing directly —
      // this view creates an upstream PR, so every attempt goes through the explicit Enter.
      setRun({ kind: 'idle' });
      // Re-read the branch: switching it in another terminal is how a refusal gets fixed.
      recheck();
    }
  });

  return (
    <ViewShell
      title="Create pull request"
      subtitle="open PR / MR for the sprint branch"
      suppressScrollArrows={choosing}
    >
      {ui.helpOpen ? (
        <HelpOverlay />
      ) : (
        <Body prep={prep} run={run} useAi={useAi} listActive={!ui.modalOpen} onChooseRepository={chooseRepository} />
      )}
    </ViewShell>
  );
};

/**
 * Pre-flight for the `runCreate` handler: the PATH gate for the AI step, then the sprint dir. The
 * gate comes FIRST: the create-pr AI session spawns the `createPr` row's provider CLI, so a missing
 * binary surfaces the same actionable "binary not found" message every other AI flow gives, instead
 * of an opaque spawn failure mid-run. Only relevant when AI authoring is on — the template path
 * spawns no AI. Resolves the sprint dir via the tolerant id-prefix resolver (both `<id>--<slug>/` and
 * the legacy bare `<id>/`) — the view only holds the sprint id, not the entity. Returns the failure
 * `RunState` on error so the caller can `setRun` it directly.
 */
const resolveSprintDirForPr = async (
  deps: AppDeps,
  sprintId: SprintId,
  useAi: boolean
): Promise<Result<AbsolutePath, RunState>> => {
  if (useAi) {
    const gate = await checkCli('create-pr', deps.settings);
    if (gate !== undefined && !gate.ok) {
      return Result.error({ kind: 'error', message: gate.reason });
    }
  }
  const resolvedDir = await resolveSprintDir(deps.storage.dataRoot, sprintId);
  if (resolvedDir === undefined) {
    return Result.error({ kind: 'error', message: 'sprint dir: not found on disk' });
  }
  const sprintDir = AbsolutePath.parse(resolvedDir);
  if (!sprintDir.ok) {
    return Result.error({ kind: 'error', message: `sprint dir: ${sprintDir.error.message}` });
  }
  return Result.ok(sprintDir.value);
};

interface ExecuteCreatePrFlowArgs {
  readonly deps: AppDeps;
  readonly ready: ReadyPrep;
  readonly sprintDir: AbsolutePath;
  readonly useAi: boolean;
}

/**
 * Build the createPr provider + flow and run it. Rebuilds the provider from the `createPr`
 * settings row rather than reusing `deps.provider` (the wire-time seed keyed on the `implement`
 * row) — in a mixed-provider config that would hand the createPr model string to the implement
 * provider's CLI, a provider/model mismatch. The model is already sourced from
 * `ai.createPr.model`, so the provider must match it.
 *
 * The composed skill source is built directly via `buildComposedSkillSource` rather than through
 * `launchFlow` — this view never reaches that dispatch switch (see `flowMountsSkills`'s doc
 * comment). The snapshot is intentionally project-less: this is a one-shot summarisation step
 * over an already-pushed diff, not a per-repo engineering session, so the project-scoped skill
 * source (detect-skills output) contributes nothing here by design, and omitting it keeps this
 * view's composition symmetric with the CLI command's (which has no project on hand either).
 */
const executeCreatePrFlow = async (args: ExecuteCreatePrFlowArgs): Promise<RunState> => {
  const { deps, ready, sprintDir, useAi } = args;
  const resolvedProvider = deps.settings.ai.createPr.provider;
  const effort = resolveEffort('createPr', deps.settings);
  const provider = createAiProvider({
    flow: 'createPr',
    ai: deps.settings.ai,
    harnessConfig: deps.settings.harness,
    eventBus: deps.eventBus,
  });
  const skillSource = buildComposedSkillSource(
    { app: deps, storage: deps.storage },
    {},
    resolvedProvider,
    'create-pr',
    deps.settings,
    {}
  );
  const skillsAdapter = createSkillsAdapter({ provider: resolvedProvider, logger: deps.logger });
  const flow = createCreatePrFlow(
    {
      sprintRepo: deps.sprintRepo,
      sprintExecutionRepo: deps.sprintExecutionRepo,
      taskRepo: deps.taskRepo,
      pullRequestCreator: deps.pullRequestCreator,
      gitRunner: deps.gitRunner,
      eventBus: deps.eventBus,
      clock: deps.clock,
      provider,
      templateLoader: deps.templateLoader,
      writeFile: deps.writeFile,
      logger: deps.logger,
      model: deps.settings.ai.createPr.model,
      ...(effort !== undefined ? { effort } : {}),
      skillSource,
      skillsAdapter,
    },
    { useAi, providerId: resolvedProvider }
  );
  const result = await flow.execute({
    input: {
      sprintId: ready.sprintId,
      cwd: ready.repository.path,
      sprintDir,
      base: ready.base,
      draft: DEFAULT_DRAFT,
    },
  });
  if (!result.ok) {
    return { kind: 'error', message: result.error.error.message };
  }
  return { kind: 'done', url: result.value.ctx.output!.url };
};

interface BodyProps {
  readonly prep: PrepState;
  readonly run: RunState;
  readonly useAi: boolean;
  readonly listActive: boolean;
  readonly onChooseRepository: (repository: Repository) => void;
}

const repositoryIdOf = (r: Repository): string => String(r.id);

interface RepositoryChoiceProps {
  readonly repositories: readonly Repository[];
  readonly active: boolean;
  readonly onChoose: (repository: Repository) => void;
}

const RepositoryChoice = ({ repositories, active, onChoose }: RepositoryChoiceProps): React.JSX.Element => {
  const { rows } = useBreakpoint();
  return (
    <Card title="Which repository?" tone="rule">
      <Text dimColor>
        This sprint has tasks in {String(repositories.length)} repositories. Each one needs its own pull request.
      </Text>
      <Box flexDirection="column" marginTop={spacing.section}>
        <WindowedList<Repository>
          items={repositories}
          getId={repositoryIdOf}
          visibleRows={listCapacity(rows, { min: 4, max: 10 })}
          active={active}
          onSubmit={onChoose}
          renderItem={(r, focused) => (
            <Text wrap="truncate-end">
              <Text color={focused ? inkColors.primary : inkColors.muted} bold={focused}>
                {focused ? glyphs.actionCursor : ' '} {r.name}
              </Text>
              <Text dimColor>
                {' '}
                {glyphs.emDash} {String(r.path)}
              </Text>
            </Text>
          )}
        />
      </Box>
    </Card>
  );
};

/**
 * Flat if-returns instead of a nested ternary chain — same branch order and same JSX as before,
 * just laid out as one branch per line (mirrors `SprintDetailContent` in sprint-detail-view.tsx,
 * the established fix for this exact cognitive-complexity shape in this codebase).
 */
const Body = (props: BodyProps): React.JSX.Element => {
  const content = renderBody(props);
  return (
    <Box flexDirection="column" paddingX={spacing.indent} marginTop={spacing.section}>
      {content}
    </Box>
  );
};

const renderBody = ({ prep, run, useAi, listActive, onChooseRepository }: BodyProps): React.JSX.Element => {
  if (prep.kind === 'loading') return <Spinner label="Checking the branch and its remote…" />;
  if (prep.kind === 'choose-repository') {
    return <RepositoryChoice repositories={prep.repositories} active={listActive} onChoose={onChooseRepository} />;
  }
  if (prep.kind === 'error') {
    return (
      <Card title="Cannot open PR" tone="rule">
        <Text color={inkColors.error}>
          {glyphs.bullet} {prep.message}
        </Text>
        <Text dimColor>press r to check again</Text>
      </Card>
    );
  }
  if (run.kind === 'idle') {
    const hasPullRequest = prep.pullRequestUrl !== undefined;
    return (
      <Card title="Confirm" tone="rule">
        <Text>
          Repository <Text bold>{prep.repository.name}</Text> <Text dimColor>({String(prep.repository.path)})</Text>
        </Text>
        <Text>
          Branch <Text bold>{prep.branch}</Text> {glyphs.arrowRight} base <Text bold>{prep.base}</Text> {glyphs.bullet}{' '}
          draft: <Text bold>{DEFAULT_DRAFT ? 'yes' : 'no'}</Text>
        </Text>
        <Text>
          AI-authored: <Text bold>{useAi ? 'yes' : 'no'}</Text> {glyphs.bullet} press <Text bold>a</Text> to toggle
        </Text>
        {hasPullRequest && (
          <Box flexDirection="column" marginY={spacing.section}>
            <Text>
              This sprint already has a pull request: <Text bold>{prep.pullRequestUrl}</Text>
            </Text>
            <Text dimColor>
              A new push to its branch updates it. Open another one only for a different repository, or once it is
              closed.
            </Text>
          </Box>
        )}
        <Text dimColor>
          press <Text bold>enter</Text> to open {hasPullRequest ? 'another PR' : 'the PR'} · esc to back out · use the
          CLI for another base / draft / title / body
        </Text>
      </Card>
    );
  }
  if (run.kind === 'running') return <Spinner label="Opening pull request…" />;
  if (run.kind === 'done') {
    return (
      <Card title="Done" tone="rule">
        <Text>
          <Text color={inkColors.primary} bold>
            {glyphs.check}{' '}
          </Text>
          <Text bold>{run.url}</Text>
        </Text>
      </Card>
    );
  }
  return (
    <Card title="Failed" tone="rule">
      <Text color={inkColors.error}>
        {glyphs.bullet} {run.message}
      </Text>
      <Text dimColor>press r to retry</Text>
    </Card>
  );
};
