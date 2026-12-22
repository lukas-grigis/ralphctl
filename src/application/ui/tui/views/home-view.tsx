/**
 * Home view — the persistent landing page.
 *
 * Layout:
 *   1. Banner (handled by ViewShell).
 *   2. Section stamp.
 *   3. State summary card: current project + sprint + counts + lifecycle pipeline.
 *   4. Action menu — what needs attention, the next step, then the stable navigation rows.
 *
 * The cursor starts on the next step and ↵ does it, through the same launcher the Flows screen uses.
 *
 * Presentation chunks (state card, menu builder) live under `home-internals/`; this file
 * orchestrates state + effects + key handling.
 */

import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { ViewShell } from '@src/application/ui/tui/components/view-shell.tsx';
import { ActionMenu } from '@src/application/ui/tui/components/action-menu.tsx';
import { glyphs, inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import { useOverlayState } from '@src/application/ui/tui/runtime/ui-state-context.tsx';
import { useRouter } from '@src/application/ui/tui/runtime/router.tsx';
import { useSelection } from '@src/application/ui/tui/runtime/selection-context.tsx';
import { useAppStateSnapshot } from '@src/application/ui/tui/runtime/use-app-state-snapshot.ts';
import { HelpOverlay } from '@src/application/ui/tui/components/help-overlay.tsx';
import { useLaunchCreateSprint } from '@src/application/ui/tui/runtime/use-launch-create-sprint.ts';
import { StateCard } from '@src/application/ui/tui/views/home-internals/state-card.tsx';
import type { LiveRun } from '@src/application/ui/tui/views/home-internals/next-step-items.ts';
import {
  buildNextSteps,
  nextStepsInputFromSnapshot,
  type NextStepAction,
} from '@src/application/ui/shared/next-steps.ts';
import { useSuppressGlobalHints, useViewHints } from '@src/application/ui/tui/runtime/use-view-hints.tsx';
import { buildMenuItems, type WaitingRun } from '@src/application/ui/tui/views/home-internals/menu-items.ts';
import { useSessions } from '@src/application/ui/tui/runtime/sessions-context.tsx';
import { useAwaitingSessions } from '@src/application/ui/tui/runtime/use-awaiting-sessions.ts';
import { useInterrupted } from '@src/application/ui/tui/views/home-internals/use-interrupted.ts';
import { useResumeLaunch } from '@src/application/ui/tui/views/home-internals/use-resume-launch.ts';
import type { AppStateSnapshot } from '@src/application/ui/shared/state-snapshot.ts';
import type { LiveSprintOwner } from '@src/business/runs/find-live-sprint-owner.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';

type SelectionApi = ReturnType<typeof useSelection>;

/**
 * Transient "✓ now on <sprint-name>" feedback line lives above the action menu for ~3 seconds
 * after any sprint switch — inline shortcut, picker pick, sprint-detail `m`, or create-sprint
 * completion. Same pattern as sprints-view's inline feedback. The interval is short enough to
 * not steal attention from the next action; long enough to confirm the switch landed.
 */
const SWITCH_FEEDBACK_MS = 3000;

/**
 * Transient "✓ now on <sprint-name>" line above the menu. Fed by the shared `selection.lastSwitch`
 * record — fires for picker / sprint-detail `m` / create-sprint reseat / inline shortcut from
 * another view. Auto-clears via a window check on each render (not an interval) so the line just
 * stops rendering after the threshold expires; a separate `dismissedAt` keeps user-driven "ack"
 * semantics out of scope here — the timer alone is sufficient.
 */
const useSwitchToast = (
  selection: SelectionApi
): { readonly visible: boolean; readonly lastSwitch: SelectionApi['lastSwitch'] } => {
  // Re-render once when the switch window expires so the toast disappears without waiting for
  // an external trigger. `+ 50ms` slack avoids edge cases where the timer fires fractionally
  // before the freshness check resolves to "stale". A real reducer bump is required: an
  // identity updater like `setLocalError((curr) => curr)` bails out of the re-render under
  // React's Object.is check, leaving the toast painted forever on an otherwise idle Home.
  const [, forceRender] = useReducer((n: number) => n + 1, 0);
  const lastSwitch = selection.lastSwitch;
  useEffect(() => {
    if (lastSwitch === undefined) return undefined;
    const elapsed = Date.now() - lastSwitch.at;
    const remaining = SWITCH_FEEDBACK_MS - elapsed;
    if (remaining <= 0) return undefined;
    const id = setTimeout(() => {
      // The render itself reads the freshness window — there's nothing to flip on this side
      // beyond forcing a paint.
      forceRender();
    }, remaining + 50);
    return (): void => clearTimeout(id);
  }, [lastSwitch]);

  const visible =
    lastSwitch !== undefined &&
    Date.now() - lastSwitch.at < SWITCH_FEEDBACK_MS &&
    lastSwitch.sprintId === selection.sprintId;

  return { visible, lastSwitch };
};

/**
 * Local error toasts (e.g. "✗ pick a project first") — pure local state because they don't
 * correspond to a sprint switch, just a rejected action. Shares the same fade duration as the
 * switch toast so the two read as one family of transient feedback.
 */
const useLocalErrorFlash = (): {
  readonly localError: string | undefined;
  readonly flashErr: (text: string) => void;
} => {
  const [localError, setLocalError] = useState<string | undefined>(undefined);
  const timerRef = useRef<NodeJS.Timeout | undefined>(undefined);
  const flashErr = useCallback((text: string): void => {
    setLocalError(text);
    if (timerRef.current !== undefined) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setLocalError(undefined);
      timerRef.current = undefined;
    }, SWITCH_FEEDBACK_MS);
  }, []);
  // Drop the timer on unmount so a quick navigate-away doesn't leak a setState into a tree
  // that's no longer mounted.
  useEffect(
    () => (): void => {
      if (timerRef.current !== undefined) clearTimeout(timerRef.current);
    },
    []
  );
  return { localError, flashErr };
};

/**
 * Inline-shortcut + `+` hotkey for launching create-sprint. Watched outside the ActionMenu's
 * hotkey machinery because `+` is shift-bound on many keyboards (not portable as a registered
 * MenuItem hotkey glyph). Gating on `hasProject` matches the menu-row `disabledReason` semantics
 * so both entry points behave identically.
 */
const useCreateSprintHotkey = (args: {
  readonly modalOpen: boolean;
  readonly promptActive: boolean;
  readonly hasProject: boolean;
  readonly flashErr: (text: string) => void;
  readonly launchCreateSprint: () => Promise<void>;
}): void => {
  useInput(
    (input) => {
      if (args.modalOpen) return;
      if (input !== '+') return;
      if (!args.hasProject) {
        args.flashErr(`${glyphs.cross} pick a project first (Projects ${glyphs.arrowRight} open one)`);
        return;
      }
      void args.launchCreateSprint();
    },
    { isActive: !args.promptActive }
  );
};

interface HomeMenuItemsArgs {
  readonly router: ReturnType<typeof useRouter>;
  readonly selection: SelectionApi;
  readonly hasProject: boolean;
  readonly snapshot: AppStateSnapshot | undefined;
  readonly snapshotLoading: boolean;
  readonly currentSprint: Sprint | undefined;
  readonly recentSprints: readonly Sprint[];
  readonly switchSprintDisabled: string | undefined;
  readonly addTicketDisabled: string | undefined;
  readonly launchCreateSprint: () => Promise<void>;
  readonly interrupted: ReturnType<typeof useInterrupted>;
  readonly resumeImplement: () => void;
  readonly waitingRuns: readonly WaitingRun[];
  readonly liveRuns: readonly LiveRun[];
  readonly launchFlow: (flowId: string) => void;
}

/** Footer hints that do nothing on Home. */
const HOME_INERT_KEYS = ['esc', 'h'] as const;

/** Minute-level age labels need only a slow refresh. */
const HOME_CLOCK_TICK_MS = 30_000;

/** `open-sprint` is always about stuck work, so the sprint opens on it. */
const openStep = (
  router: ReturnType<typeof useRouter>,
  action: Exclude<NextStepAction, 'create-sprint'>,
  sprint: Sprint | undefined
): void => {
  switch (action) {
    case 'open-sprint':
      if (sprint !== undefined)
        router.push({ id: 'sprint-detail', props: { sprintId: sprint.id, focusBlocked: true } });
      return;
    case 'add-ticket':
      if (sprint !== undefined) router.push({ id: action, props: { sprintId: sprint.id } });
      return;
    default:
      router.push({ id: action });
  }
};

/** Builds the action-menu rows via {@link buildMenuItems}, wiring each callback to the router /
 *  selection / create-sprint launcher. Isolated so the orchestrator's dependency array doesn't
 *  double as inline callback wiring. */
const useHomeMenuItems = ({
  router,
  selection,
  hasProject,
  snapshot,
  snapshotLoading,
  currentSprint,
  recentSprints,
  switchSprintDisabled,
  addTicketDisabled,
  launchCreateSprint,
  interrupted,
  resumeImplement,
  waitingRuns,
  liveRuns,
  launchFlow,
}: HomeMenuItemsArgs): ReturnType<typeof buildMenuItems> => {
  // The `[WAITING] … 12m` / `interrupted … ago` labels read the clock: a slow tick keeps the memo from freezing them.
  const [clockTick, tick] = useReducer((n: number) => n + 1, 0);
  const hasAgedRows = waitingRuns.length > 0 || liveRuns.length > 0 || interrupted.tasks.length > 0;
  useEffect(() => {
    if (!hasAgedRows) return undefined;
    const id = setInterval(tick, HOME_CLOCK_TICK_MS);
    return (): void => clearInterval(id);
  }, [hasAgedRows]);
  return useMemo(
    () =>
      buildMenuItems({
        hasProject,
        steps: snapshot === undefined ? [] : buildNextSteps(nextStepsInputFromSnapshot(snapshot)).steps,
        liveRuns,
        ownedElsewhere: interrupted.owner !== undefined,
        loading: snapshotLoading,
        currentSprint,
        recentSprints,
        selectionSprintId: selection.sprintId,
        switchSprintDisabled,
        addTicketDisabled,
        waitingRuns,
        interruptedTasks: interrupted.tasks,
        interruptedFacts: interrupted.facts,
        now: Date.now(),
        onResumeImplement: resumeImplement,
        onLaunchFlow: launchFlow,
        onAction: (action): void => {
          if (action === 'create-sprint') void launchCreateSprint();
          else openStep(router, action, currentSprint);
        },
        onOpenRun: (sessionId) => router.push({ id: 'execute', props: { sessionId } }),
        onPushHome: (id) => router.push({ id }),
        onPushAddTicket: (sprintId) => router.push({ id: 'add-ticket', props: { sprintId } }),
        onSwitchSprint: (s) => selection.setSprint(s.id, s.name, s.status),
        onLaunchCreateSprint: () => {
          void launchCreateSprint();
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `clockTick` re-reads `Date.now()` for the age labels
    [
      router,
      hasProject,
      snapshot,
      snapshotLoading,
      switchSprintDisabled,
      addTicketDisabled,
      selection,
      recentSprints,
      currentSprint,
      launchCreateSprint,
      interrupted,
      resumeImplement,
      waitingRuns,
      liveRuns,
      launchFlow,
      clockTick,
    ]
  );
};

/** The two transient feedback lines shown above the action menu — switch confirmation and
 *  local errors are mutually rare, but both may in principle be visible in the same render. */
const HomeFeedbackLines = ({
  switchToastVisible,
  switchLabel,
  localError,
}: {
  readonly switchToastVisible: boolean;
  readonly switchLabel: string | undefined;
  readonly localError: string | undefined;
}): React.JSX.Element => (
  <>
    {switchToastVisible && switchLabel !== undefined && (
      <Box paddingX={spacing.indent} marginTop={spacing.section}>
        <Text color={inkColors.success}>{`${glyphs.check} now on ${switchLabel}`}</Text>
      </Box>
    )}
    {localError !== undefined && (
      <Box paddingX={spacing.indent} marginTop={spacing.section}>
        <Text color={inkColors.error}>{localError}</Text>
      </Box>
    )}
  </>
);

/** Stands in for the Implement step: starting it here would only wait for the other process's lock and fail. */
const OwnerLine = ({ owner }: { readonly owner: LiveSprintOwner | undefined }): React.JSX.Element | null =>
  owner === undefined ? null : (
    <Box paddingX={spacing.indent} marginTop={spacing.section}>
      <Text color={inkColors.info}>
        {glyphs.infoGlyph} Another ralphctl (pid {String(owner.pid)}) is working on this sprint. You can start Implement
        here once it stops.
      </Text>
    </Box>
  );

/** Running sessions parked on a prompt, oldest first. */
const useWaitingRuns = (): readonly WaitingRun[] => {
  const sessions = useSessions();
  const awaiting = useAwaitingSessions();
  return useMemo(
    () =>
      sessions
        .filter((s) => s.descriptor.status === 'running' && awaiting.has(s.descriptor.id))
        .map((s) => ({
          sessionId: s.descriptor.id,
          title: s.descriptor.title,
          since: awaiting.get(s.descriptor.id) ?? s.descriptor.startedAt,
        }))
        .sort((a, b) => a.since - b.since),
    [sessions, awaiting]
  );
};

/** What needs the operator before anything else: runs parked on a prompt and tasks a dead harness left behind. */
const useAttention = (
  snapshot: AppStateSnapshot | undefined,
  reload: () => void
): {
  readonly waitingRuns: readonly WaitingRun[];
  readonly interrupted: ReturnType<typeof useInterrupted>;
  readonly launchFlow: (flowId: string) => void;
  readonly resumeImplement: () => void;
  /** Changes when the first thing to do changes. */
  readonly attentionKey: string;
  readonly launchError: string | undefined;
} => {
  const waitingRuns = useWaitingRuns();
  const interrupted = useInterrupted(snapshot, reload);
  const { launch, resume, launchError } = useResumeLaunch(snapshot, reload, interrupted.dismissStale);
  const launchFlow = useCallback((flowId: string): void => void launch(flowId), [launch]);
  const hasAttention = interrupted.tasks.length > 0 || waitingRuns.length > 0;
  const attentionKey = `${hasAttention ? 'attention' : 'plain'}|${String(interrupted.owner?.pid)}`;
  return { attentionKey, waitingRuns, interrupted, launchFlow, resumeImplement: resume, launchError };
};

/** Why the quick actions are unavailable, straight from the snapshot — `undefined` means available. */
const gatingReasons = (
  hasProject: boolean,
  currentSprint: Sprint | undefined
): { readonly switchSprintDisabled: string | undefined; readonly addTicketDisabled: string | undefined } => ({
  switchSprintDisabled: !hasProject ? 'no project loaded' : undefined,
  addTicketDisabled:
    currentSprint === undefined
      ? 'pick a sprint first'
      : currentSprint.status !== 'draft'
        ? `sprint is ${currentSprint.status} — tickets can only be added in draft`
        : undefined,
});

/** Runs moving on their own for the current sprint; one parked on a prompt already leads the attention group. */
const useLiveRuns = (sprintId: string | undefined): readonly LiveRun[] => {
  const sessions = useSessions();
  const awaiting = useAwaitingSessions();
  return useMemo(
    () =>
      sessions
        .map((s) => s.descriptor)
        .filter(
          (d) =>
            sprintId !== undefined && d.status === 'running' && d.pinnedSprintId === sprintId && !awaiting.has(d.id)
        )
        .map((d) => ({ sessionId: d.id, title: d.title, startedAt: d.startedAt })),
    [sessions, awaiting, sprintId]
  );
};

/**
 * The snapshot, held through a background reload of the same selection. Dropping it for those frames would
 * blank the card and pull rows from under the cursor just as the user presses ↵.
 */
const useHeldSnapshot = (
  state: ReturnType<typeof useAppStateSnapshot>['state'],
  selection: SelectionApi
): AppStateSnapshot | undefined => {
  const key = `${selection.projectId ?? ''}|${selection.sprintId ?? ''}`;
  const held = useRef<{ readonly key: string; readonly value: AppStateSnapshot } | undefined>(undefined);
  useEffect(() => {
    if (state.kind === 'ok') held.current = { key, value: state.value };
  }, [state, key]);
  if (state.kind === 'ok') return state.value;
  return state.kind === 'loading' && held.current?.key === key ? held.current.value : undefined;
};

export const HomeView = (): React.JSX.Element => {
  const router = useRouter();
  const ui = useOverlayState();
  const selection = useSelection();

  const { state, reload } = useAppStateSnapshot();

  const snapshot = useHeldSnapshot(state, selection);
  const hasProject = snapshot?.project !== undefined;
  const currentSprint = snapshot?.sprint;
  // Covers the pre-fetch `idle` tick as well as `loading` — matches the guard sibling views
  // (sprints-view, pick-sprint-view, projects-view, …) use for their own `LoadingRow`. Without
  // it, the single-render `idle` frame shows a blank hero card indistinguishable from "no data".
  const snapshotLoading = snapshot === undefined && (state.kind === 'loading' || state.kind === 'idle');

  // Refresh the cached breadcrumb status chip from every fresh snapshot load — flows route
  // back to Home after a run settles, so this is where a plan/implement/close transition
  // first becomes visible. syncSprintStatus no-ops unless the loaded sprint is still the
  // selected one, so firing on every load is safe.
  const syncSprintStatus = selection.syncSprintStatus;
  useEffect(() => {
    if (currentSprint !== undefined) syncSprintStatus(currentSprint.id, currentSprint.status);
  }, [currentSprint, syncSprintStatus]);
  // Stabilise the empty-array fallback so downstream `useMemo`s keyed on `recentSprints` don't
  // re-run whenever this render's `??` would allocate a fresh `[]`.
  const recentSprints = useMemo(() => snapshot?.recentSprints ?? [], [snapshot?.recentSprints]);

  const { attentionKey, waitingRuns, interrupted, launchFlow, resumeImplement, launchError } = useAttention(
    snapshot,
    reload
  );
  const liveRuns = useLiveRuns(currentSprint?.id);

  const { visible: switchToastVisible, lastSwitch } = useSwitchToast(selection);
  const { localError, flashErr } = useLocalErrorFlash();

  // Launch create-sprint via the shared sprint-bound launcher. Reseat-on-completion fires
  // `selection.setSprint` — which writes to `lastSwitch` and feeds the toast line. Failures
  // (no project) flash a local error instead.
  const launchCreateSprint = useLaunchCreateSprint({
    onError: flashErr,
    noProjectMessage: `${glyphs.cross} pick a project first (Projects ${glyphs.arrowRight} open one)`,
  });

  useCreateSprintHotkey({
    modalOpen: ui.modalOpen,
    promptActive: ui.promptActive,
    hasProject,
    flashErr,
    launchCreateSprint,
  });

  const items = useHomeMenuItems({
    router,
    selection,
    hasProject,
    snapshot,
    snapshotLoading,
    currentSprint,
    recentSprints,
    ...gatingReasons(hasProject, currentSprint),
    launchCreateSprint,
    interrupted,
    resumeImplement,
    waitingRuns,
    liveRuns,
    launchFlow,
  });
  useViewHints([
    { keys: '↑/↓', label: 'move' },
    { keys: '↵', label: 'select' },
  ]);
  // Home is the root: esc has nowhere to go and `h` is already here.
  useSuppressGlobalHints(HOME_INERT_KEYS);

  return (
    <ViewShell title="Home" subtitle="Where do we start today?">
      {ui.helpOpen ? (
        <HelpOverlay />
      ) : (
        <Box flexDirection="column">
          <StateCard state={snapshot} loading={snapshotLoading} />
          <HomeFeedbackLines
            switchToastVisible={switchToastVisible}
            switchLabel={lastSwitch?.sprintLabel}
            localError={localError ?? launchError}
          />
          <OwnerLine owner={interrupted.owner} />
          <Box marginY={spacing.section}>
            {/* Remount once the snapshot lands, when the sprint changes, and when the attention group or another process comes or goes, so the
                cursor always starts on the first thing to do rather than on whatever row the loading menu had. */}
            <ActionMenu
              key={`${attentionKey}|${snapshotLoading ? 'loading' : (currentSprint?.id ?? 'none')}`}
              items={items}
              active={!ui.modalOpen}
            />
          </Box>
        </Box>
      )}
    </ViewShell>
  );
};
