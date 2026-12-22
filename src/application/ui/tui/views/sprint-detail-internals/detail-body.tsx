/**
 * Sprint detail — view-model.
 *
 * `useSprintDetailBody` owns every hook call and side-effect handler the detail view needs
 * (loading the sprint bundle, the flat focus cursor, inline-expand state, edit / unblock /
 * remove-ticket handlers, footer hints, the local shortcut map) and hands back exactly the
 * props `SprintDetailView` renders. The async action handlers live in `detail-handlers.ts`
 * (`buildSprintDetailHandlers` and the `runUnblock` / `runRemoveTicket` helpers it wraps); the
 * presentational render branch — help overlay > load/error states > remove confirm > the
 * loaded card list — lives in `detail-content.tsx` (`SprintDetailContent`).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useEditField } from '@src/application/ui/tui/runtime/use-edit-field.ts';
import { useIsMounted } from '@src/application/ui/tui/runtime/use-is-mounted.ts';
import { usePromptQueue } from '@src/application/ui/tui/prompts/prompt-context.tsx';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import type { Project } from '@src/domain/entity/project.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import type { Task, TaskStatus } from '@src/domain/entity/task.ts';
import type { Ticket } from '@src/domain/entity/ticket.ts';
import { latestRecordedEvaluation } from '@src/business/task/evaluation-artifact.ts';
import { useDeps } from '@src/application/ui/tui/runtime/deps-context.tsx';
import { useRouter, useViewProps } from '@src/application/ui/tui/runtime/router.tsx';
import { useOverlayState, type OverlayApi } from '@src/application/ui/tui/runtime/ui-state-context.tsx';
import { useViewHints, type ViewHint } from '@src/application/ui/tui/runtime/use-view-hints.tsx';
import { useSelection } from '@src/application/ui/tui/runtime/selection-context.tsx';
import { useUnblockTask } from '@src/application/ui/tui/runtime/use-unblock-task.ts';
import { useSprintDetailShortcuts } from '@src/application/ui/tui/views/sprint-detail-internals/shortcuts.ts';
import {
  buildFocusList,
  clampFocusIndex,
  nextBlockedIndex,
  sectionWindowCards,
  type FocusItem,
  type JumpControls,
} from '@src/application/ui/tui/views/sprint-detail-internals/focus-list.ts';
import { useListWindow } from '@src/application/ui/tui/components/windowed-list.tsx';
import { useBreakpoint } from '@src/application/ui/tui/runtime/use-breakpoint.ts';
import type { AsyncLoadState } from '@src/application/ui/tui/runtime/use-async-load.ts';
import {
  type SprintBundle,
  useSprintBundle,
} from '@src/application/ui/tui/views/sprint-detail-internals/use-sprint-bundle.ts';
import {
  buildSprintDetailHandlers,
  type SprintDetailHandlers,
} from '@src/application/ui/tui/views/sprint-detail-internals/detail-handlers.ts';
import { buildShortcutsActions } from '@src/application/ui/tui/views/sprint-detail-internals/detail-shortcuts-actions.ts';
import type { PublishPlan } from '@src/application/ui/tui/views/sprint-detail-internals/publish-ticket.ts';
import type { SprintDetailContentProps } from '@src/application/ui/tui/views/sprint-detail-internals/detail-content.tsx';

export interface SprintDetailProps extends Readonly<Record<string, unknown>> {
  readonly sprintId: SprintId;
  /** Opened to unblock: start on the first blocked task, so `u` works at once. */
  readonly focusBlocked?: boolean;
}

interface FocusedSelection {
  readonly focusedTicket: Ticket | undefined;
  /** Ticket under the cursor regardless of sprint status — gates the `p` publish chord. */
  readonly focusedTicketRow: Ticket | undefined;
  readonly focusedTodoTask: Task | undefined;
  readonly focusedStuckTask: Task | undefined;
  /** Focused task carrying a recorded evaluation verdict — gates the `v` chord and its hint. */
  readonly focusedEvaluatedTask: Task | undefined;
  readonly canEdit: boolean;
}

/**
 * True for a task status `u` can act on. Covers `blocked` (maxAttempts exhausted / verify
 * failed), `in_progress` with a settled last attempt (crash recovery after Ctrl-C / watchdog
 * kill), AND a `todo` task stranded on a still-`review` sprint — the state left behind when
 * `unblockTaskUseCase`'s `review` → `active` hop revives the task but fails to persist the
 * sprint's second hop (see `finishInterruptedReopen` in `business/task/unblock-task.ts`). All
 * three map to the same operator action: press `u`.
 */
const isStuckTaskStatus = (status: TaskStatus, sprintStatus: Sprint['status'] | undefined): boolean =>
  status === 'blocked' || status === 'in_progress' || (status === 'todo' && sprintStatus === 'review');

/**
 * Derive the "what's under the cursor" selection from the flat focus list. Feeds the `e` edit
 * gate, the `u` unblock gate, and the hint row — all three read off this one pass. Pure: same
 * `focusList` + `cursorIdx` + `ticketsEditable` + `sprintStatus` always yields the same selection,
 * so it lives outside the component body as a plain helper rather than a hook.
 */
const deriveFocusedSelection = (
  focusList: readonly FocusItem[],
  cursorIdx: number,
  ticketsEditable: boolean,
  sprintStatus: Sprint['status'] | undefined
): FocusedSelection => {
  const focusedNow = focusList[Math.min(cursorIdx, Math.max(0, focusList.length - 1))];
  const focusedNowTask = focusedNow?.kind === 'task' ? focusedNow.task : undefined;
  const focusedStuckTask =
    focusedNowTask !== undefined && isStuckTaskStatus(focusedNowTask.status, sprintStatus) ? focusedNowTask : undefined;
  const focusedTicketRow = focusedNow?.kind === 'ticket' ? focusedNow.ticket : undefined;
  const focusedTicket = ticketsEditable ? focusedTicketRow : undefined;
  const focusedTodoTask =
    focusedNow?.kind === 'task' && focusedNow.task.status === 'todo' ? focusedNow.task : undefined;
  // Any focused task with a verdict on some attempt — status-agnostic on purpose: a done task's
  // passing verdict is as worth reading as a blocked one's critique.
  const focusedEvaluatedTask =
    focusedNow?.kind === 'task' && latestRecordedEvaluation(focusedNow.task) !== undefined
      ? focusedNow.task
      : undefined;
  const canEdit = focusedTicket !== undefined || focusedTodoTask !== undefined;
  return { focusedTicket, focusedTicketRow, focusedTodoTask, focusedStuckTask, focusedEvaluatedTask, canEdit };
};

/** Stable identity for the flat focus list — see the `useMemo` call site for why it matters. */
const focusItemId = (item: FocusItem): string =>
  item.kind === 'ticket' ? `ticket:${String(item.ticket.id)}` : `task:${String(item.task.id)}`;

interface UseFocusModelArgs {
  readonly focusList: readonly FocusItem[];
  readonly ticketsEditable: boolean;
  readonly modalOpen: boolean;
  readonly loaded: boolean;
  /** Feeds the third `focusedStuckTask` case — a `todo` task stranded on a `review` sprint. */
  readonly sprintStatus: Sprint['status'] | undefined;
  readonly focusBlocked: boolean;
}

export interface FocusModel extends FocusedSelection {
  readonly cursorIdx: number;
  /** Count of `kind === 'task' && status === 'blocked'` entries anywhere in `focusList`. */
  readonly blockedCount: number;
  readonly jump: JumpControls;
}

/**
 * Own the flat focus cursor (windowed across both the tickets + tasks panes) and the derived
 * "what's under the cursor" selection. `visibleRows` reuses the same per-pane budget the child
 * panes use individually, doubled to cover both sections since the cursor walks them as one
 * flat list even though they render as two panes.
 *
 * **Jump-to-blocked (`B`).** See `focus-list.ts`'s `JumpControls` doc comment for why this needs
 * a takeover rather than reaching into `useListWindow`'s cursor. `jumpOverrideIdx` is `undefined`
 * until the first `B` press; from then on it — not `useListWindow`'s own id-tracked index — drives
 * `cursorIdx` for the rest of this mount, and `useListWindow` is paused (`active` goes `false`,
 * not unmounted) so it never double-handles a keypress once the override engages.
 */
const useFocusModel = (args: UseFocusModelArgs): FocusModel => {
  const { focusList, ticketsEditable, modalOpen, loaded, sprintStatus, focusBlocked } = args;
  const { rows } = useBreakpoint();
  const focusVisibleRows = Math.max(8, sectionWindowCards(rows) * 2);
  // Id-stable cursor over the flat focus list. Items are keyed as `ticket:<id>` / `task:<id>`
  // matching the entity's stable domain id, so a task-list refresh or reorder keeps focus on
  // the same logical item instead of teleporting to whatever sits at the old index.
  const getFocusItemId = useMemo(() => focusItemId, []);

  const [jumpOverrideIdx, setJumpOverrideIdx] = useState<number | undefined>(undefined);
  const [seedPending, setSeedPending] = useState(focusBlocked);
  // During render, not in an effect: the first painted list already has the cursor on the blocked task.
  if (seedPending && loaded) {
    setSeedPending(false);
    setJumpOverrideIdx(nextBlockedIndex(focusList, -1));
  }

  const { focusedIndex: listCursorIdx } = useListWindow<FocusItem>({
    items: focusList,
    getId: getFocusItemId,
    visibleRows: focusVisibleRows,
    // Navigation keys (↑↓ j/k PgUp/PgDn Home/End) are owned by the hook — except once a jump
    // override is active, when `shortcuts.ts`'s `jump.moveBy` / `moveToEdge` take over instead.
    // The shortcuts hook also provides the other view-local keys (a/e/m/d/p/u/B/↵/q).
    active: modalOpen === false && loaded && jumpOverrideIdx === undefined,
  });

  const cursorIdx = jumpOverrideIdx !== undefined ? clampFocusIndex(jumpOverrideIdx, focusList.length) : listCursorIdx;
  const blockedCount = useMemo(
    () => focusList.filter((item) => item.kind === 'task' && item.task.status === 'blocked').length,
    [focusList]
  );

  const jump: JumpControls = {
    active: jumpOverrideIdx !== undefined,
    pageSize: focusVisibleRows,
    available: blockedCount > 0,
    jumpToNextBlocked: () => {
      const target = nextBlockedIndex(focusList, cursorIdx);
      if (target !== undefined) setJumpOverrideIdx(target);
    },
    moveBy: (delta) => setJumpOverrideIdx((prev) => clampFocusIndex((prev ?? cursorIdx) + delta, focusList.length)),
    moveToEdge: (edge) => setJumpOverrideIdx(edge === 'start' ? 0 : Math.max(0, focusList.length - 1)),
  };

  return {
    cursorIdx,
    blockedCount,
    jump,
    ...deriveFocusedSelection(focusList, cursorIdx, ticketsEditable, sprintStatus),
  };
};

interface BuildDetailHintsArgs {
  readonly inDetail: boolean;
  readonly ticketsEditable: boolean;
  readonly sprint: Sprint | undefined;
  readonly currentSprintId: SprintId | undefined;
  readonly focus: FocusModel;
}

/**
 * Build the local footer-hint list. Labels stay terse on purpose: the rendered strip must fit
 * a 100-column terminal on ONE line — an overflowing strip makes Yoga distribute the deficit
 * across every footer cell, mangling the whole status bar. Every hint shares one source of truth with its handler via
 * `enabledWhen`: the `a`/`d` ticket-CRUD chords are gated on `ticketsEditable` (draft only), so
 * the hints must hide on a non-draft sprint or the footer would advertise keys that do nothing.
 * `m` (mark-current) and `u` (unblock) follow the same declarative gate rather than conditional
 * spreads; `B` (jump to next blocked) does too, gated on `blockedCount > 0` regardless of where
 * the cursor currently sits — unlike `u`, which needs the cursor already parked on the stuck row.
 * Pure — lives outside the component so `useViewHints` keeps a plain call site.
 */
const buildDetailHints = (args: BuildDetailHintsArgs): readonly ViewHint[] => {
  const { inDetail, ticketsEditable, sprint, currentSprintId, focus } = args;
  const { canEdit, focusedTicketRow, focusedStuckTask, focusedEvaluatedTask, blockedCount } = focus;
  // Mirrors the `p` row's guard in `shortcuts.ts` — done sprints are immutable.
  const canPublish = focusedTicketRow !== undefined && sprint?.status !== 'done';
  return [
    { keys: '↑/↓', label: 'move' },
    { keys: '↵/o', label: inDetail ? 'toggle' : 'expand' },
    // `esc/q` collapses all expanded cards; only shown while in detail mode so the hint
    // doesn't compete with the global `esc → back` behavior when nothing is expanded.
    { keys: 'esc/q', label: 'collapse', enabledWhen: inDetail },
    { keys: 'a', label: 'add', enabledWhen: ticketsEditable },
    { keys: 'e', label: 'edit', enabledWhen: canEdit },
    { keys: 'd', label: 'remove', enabledWhen: ticketsEditable },
    {
      keys: 'p',
      label: focusedTicketRow?.link === undefined ? 'create issue' : 'comment on issue',
      enabledWhen: canPublish,
    },
    // Surface the `m` chord only when this sprint is not already the current one — once
    // they match, the action is a no-op and the hint adds noise. Suppressed while a
    // stuck task or ticket is focused so `u unblock` / `p create issue` stay on one 100-column
    // line without competing for horizontal space.
    {
      keys: 'm',
      label: 'current',
      enabledWhen:
        sprint !== undefined && currentSprintId !== sprint.id && focusedStuckTask === undefined && !canPublish,
    },
    { keys: 'u', label: 'unblock', enabledWhen: focusedStuckTask !== undefined },
    { keys: 'B', label: 'next blocked', enabledWhen: blockedCount > 0 },
    { keys: 'v', label: 'evaluation', enabledWhen: focusedEvaluatedTask !== undefined },
    // No `r reload` hint although the chord is always live: this non-shrinking strip already
    // reaches 89 columns with `u` + `B` showing, and another hint would push it past 100. The
    // help overlay lists `r`, and the reopen-conflict toast (the one moment it matters) names it.
  ];
};

export interface UseSprintDetailBodyResult {
  readonly subtitle: string;
  readonly suppressScrollArrows: boolean;
  /**
   * Last action result (`u` unblock, `m` mark-current, an inline field edit). Handed to
   * `ViewShell`'s PINNED status row rather than rendered inside the page body — this view
   * routinely overflows the viewport, and an inline line would land below the fold exactly when
   * it matters most (the reopen-refused note that explains why a revived task's sprint stayed
   * closed).
   */
  readonly feedback: string | undefined;
  readonly contentProps: SprintDetailContentProps;
}

interface SprintDetailData {
  readonly deps: AppDeps;
  readonly router: ReturnType<typeof useRouter>;
  readonly ui: OverlayApi;
  readonly selection: ReturnType<typeof useSelection>;
  readonly state: AsyncLoadState<SprintBundle, unknown>;
  readonly project: Project | undefined;
  readonly reload: () => void;
  readonly sprint: Sprint | undefined;
  readonly focusList: readonly FocusItem[];
  readonly ticketsEditable: boolean;
  readonly focus: FocusModel;
}

/**
 * Load the sprint bundle and derive the flat focus model from it. Split out of
 * `useSprintDetailBody` purely to keep that hook under the line budget — same hooks, same
 * order, just grouped by "data" vs. "local UI state + handlers + shortcuts".
 */
const useSprintDetailData = (): SprintDetailData => {
  const deps = useDeps();
  const router = useRouter();
  const ui = useOverlayState();
  const { sprintId, focusBlocked } = useViewProps<SprintDetailProps>();
  const selection = useSelection();

  const { state, project, reload } = useSprintBundle({ sprintId, deps });

  // No silent auto-sync of the selection on detail open — opening a sprint to look at it does
  // NOT make it the current one. The user explicitly presses `m` to mark it current (handler
  // below). This avoids the surprise of a passive browse swapping the active context on every
  // navigation.
  const sprint = state.kind === 'ok' ? state.value.sprint : undefined;
  // Stable identity for the empty-tasks fallback so the downstream `useMemo` doesn't re-fire
  // on every render while loading.
  const tasks = useMemo(() => (state.kind === 'ok' ? state.value.tasks : []), [state]);
  const focusList = useMemo(() => (sprint !== undefined ? buildFocusList(sprint, tasks) : []), [sprint, tasks]);

  // Ticket CRUD is only meaningful in draft. Detail-mode disables hot keys other than esc.
  const ticketsEditable = sprint?.status === 'draft';
  const focus = useFocusModel({
    focusList,
    ticketsEditable: ticketsEditable === true,
    modalOpen: ui.modalOpen,
    loaded: state.kind === 'ok',
    sprintStatus: sprint?.status,
    focusBlocked: focusBlocked === true,
  });

  return {
    deps,
    router,
    ui,
    selection,
    state,
    project,
    reload,
    sprint,
    focusList,
    ticketsEditable: ticketsEditable === true,
    focus,
  };
};

interface BuildSprintDetailResultArgs {
  readonly state: AsyncLoadState<SprintBundle, unknown>;
  readonly ui: OverlayApi;
  readonly confirmRemove: Ticket | undefined;
  readonly setConfirmRemove: (ticket: Ticket | undefined) => void;
  readonly confirmPublish: PublishPlan | undefined;
  readonly project: Project | undefined;
  readonly focusList: readonly FocusItem[];
  readonly focus: FocusModel;
  readonly openIds: ReadonlySet<string>;
  readonly ticketsEditable: boolean;
  readonly feedback: string | undefined;
  readonly edit: ReturnType<typeof useEditField>;
  readonly selection: ReturnType<typeof useSelection>;
  readonly handlers: SprintDetailHandlers;
}

/** Assemble the final `{ subtitle, suppressScrollArrows, contentProps }` shape the view renders. */
const buildSprintDetailResult = (args: BuildSprintDetailResultArgs): UseSprintDetailBodyResult => {
  const {
    state,
    ui,
    confirmRemove,
    setConfirmRemove,
    confirmPublish,
    project,
    focusList,
    focus,
    openIds,
    ticketsEditable,
    feedback,
    edit,
    selection,
    handlers,
  } = args;
  return {
    subtitle: state.kind === 'ok' ? state.value.sprint.name : 'loading',
    feedback: feedback ?? edit.feedback,
    // The ticket + task panes own the focus cursor (↑/↓ / j/k drive the windowed lists), so the
    // page ScrollRegion must NOT also consume arrows once the list is visible — otherwise both
    // would move on a single keypress. During loading / error the list isn't mounted, so the
    // page scroll keeps its arrows there.
    suppressScrollArrows: state.kind === 'ok',
    contentProps: {
      helpOpen: ui.helpOpen,
      state,
      confirmRemove,
      onCancelRemove: () => setConfirmRemove(undefined),
      onRemoveConfirmed: (target, confirmed) => void handlers.handleRemoveConfirmed(target, confirmed),
      confirmPublish,
      onPublishConfirmed: (plan, confirmed) => void handlers.handlePublishConfirmed(plan, confirmed),
      project,
      focusList,
      cursorIdx: focus.cursorIdx,
      openIds,
      ticketsEditable,
      currentSprintId: selection.sprintId,
    },
  };
};

/**
 * Refresh the cached breadcrumb status chip from every bundle this view loads — the same call
 * Home and Flows already make on their own loads, for the same reason.
 *
 * This view needs it MORE than they do: it is the one screen that can transition the sprint
 * under the operator's feet, because `u` on a `review` sprint reopens it to `active`. Without
 * the sync the header card reads ACTIVE while the breadcrumb still claims REVIEW.
 *
 * `syncSprintStatus` no-ops unless the loaded sprint is still the selected one, so firing on
 * every load is safe even while browsing a sprint that is not the current pick.
 */
const useSprintStatusChipSync = (sprint: Sprint | undefined, selection: ReturnType<typeof useSelection>): void => {
  const syncSprintStatus = selection.syncSprintStatus;
  useEffect(() => {
    if (sprint !== undefined) syncSprintStatus(sprint.id, sprint.status);
  }, [sprint, syncSprintStatus]);
};

/**
 * Own every hook call, side-effect handler, and derived value the detail view needs, and hand
 * back exactly the props `SprintDetailView` renders. Splitting this out of the view component
 * keeps the component itself a thin "call the hook, render the shell" wrapper; the state /
 * handler wiring that used to live inline is unchanged, just relocated.
 */
export const useSprintDetailBody = (): UseSprintDetailBodyResult => {
  const { deps, router, ui, selection, state, project, reload, sprint, focusList, ticketsEditable, focus } =
    useSprintDetailData();

  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set());
  const [confirmRemove, setConfirmRemove] = useState<Ticket | undefined>(undefined);
  const [confirmPublish, setConfirmPublish] = useState<PublishPlan | undefined>(undefined);
  const [feedback, setFeedback] = useState<string | undefined>(undefined);
  const inDetail = openIds.size > 0;

  // Mounted-ref guard: the operator can navigate away while an unblock / remove-ticket resolves;
  // it skips the post-await view-local writes (setFeedback / reload) on an unmounted tree.
  const mountedRef = useIsMounted();
  // Latch for the `p` publish chord — see `BuildSprintDetailHandlersArgs.publishInFlightRef`.
  const publishInFlightRef = useRef(false);

  const edit = useEditField();
  const queue = usePromptQueue();
  useSprintStatusChipSync(sprint, selection);

  useViewHints(buildDetailHints({ inDetail, ticketsEditable, sprint, currentSprintId: selection.sprintId, focus }));

  const handlers = buildSprintDetailHandlers({
    sprint,
    deps,
    focus,
    queue,
    edit,
    reload,
    mountedRef,
    setFeedback,
    unblockTask: useUnblockTask().unblockOne,
    project,
    setConfirmRemove,
    setConfirmPublish,
    publishInFlightRef,
  });

  useSprintDetailShortcuts({
    modalOpen: ui.modalOpen,
    confirmActive: confirmRemove !== undefined || confirmPublish !== undefined,
    sprint,
    inDetail,
    ticketsEditable,
    canEdit: focus.canEdit,
    isCurrent: sprint !== undefined && selection.sprintId === sprint.id,
    focusList,
    cursorIdx: focus.cursorIdx,
    focusedStuckTask: focus.focusedStuckTask,
    focusedEvaluatedTask: focus.focusedEvaluatedTask,
    jump: focus.jump,
    ...buildShortcutsActions({
      selection,
      router,
      setOpenIds,
      setConfirmRemove,
      setFeedback,
      onUnblock: handlers.handleUnblock,
      onPublish: handlers.handlePublish,
      sprintId: sprint?.id,
      openEvaluationOverlay: ui.openEvaluation,
      reload,
    }),
    handleEdit: handlers.handleEdit,
  });

  // Claim `esc` while the detail card is open so the local handler can close the card without
  // the global `router.pop()` racing it and dumping the user back to the Sprints list. (The
  // confirm-remove prompt mute is owned by `ConfirmCard`, which claims on mount.)
  const claimEscape = ui.claimEscape;
  useEffect(() => (inDetail ? claimEscape() : undefined), [inDetail, claimEscape]);

  return buildSprintDetailResult({
    state,
    ui,
    confirmRemove,
    setConfirmRemove,
    confirmPublish,
    project,
    focusList,
    focus,
    openIds,
    ticketsEditable,
    feedback,
    edit,
    selection,
    handlers,
  });
};
