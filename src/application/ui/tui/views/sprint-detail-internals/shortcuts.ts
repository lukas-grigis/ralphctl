/**
 * Keymap hook for the sprint-detail view. Encapsulates every `useInput` chord — focus
 * navigation, expand/collapse, ticket add/remove/publish, edit field, mark-current, unblock,
 * jump-to-next-blocked — into one place so the orchestrator only has to wire state and handler
 * callbacks.
 *
 * Mute conditions (help overlay open, a queued prompt is active, a remove / publish question is
 * mounted, the sprint hasn't loaded yet) are checked once at the top and short-circuit every
 * key, mirroring the original inline handler.
 */

import { useInput, type Key } from 'ink';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import type { Task } from '@src/domain/entity/task.ts';
import type { Ticket } from '@src/domain/entity/ticket.ts';
import type { FocusItem, JumpControls } from '@src/application/ui/tui/views/sprint-detail-internals/focus-list.ts';

interface SprintDetailShortcutArgs {
  readonly modalOpen: boolean;
  /** A remove or publish question is on screen and owns the keyboard. */
  readonly confirmActive: boolean;
  readonly sprint: Sprint | undefined;
  readonly inDetail: boolean;
  readonly ticketsEditable: boolean;
  readonly canEdit: boolean;
  readonly isCurrent: boolean;
  readonly focusList: readonly FocusItem[];
  readonly cursorIdx: number;
  readonly focusedStuckTask: Task | undefined;
  /** Focused task that recorded an evaluation verdict — the gate for `v`. */
  readonly focusedEvaluatedTask: Task | undefined;
  /** Jump-to-next-blocked (`B`) controls — see `focus-list.ts`'s `JumpControls` doc comment. */
  readonly jump: JumpControls;
  // Actions ------------------------------------------------------------------
  readonly closeAllExpanded: () => void;
  readonly openAddTicket: (sprintId: Sprint['id']) => void;
  readonly toggleExpand: (id: string) => void;
  // Note: moveCursor removed — cursor navigation (↑/↓ / j/k / PgUp/PgDn / Home/End) is normally
  // owned by `useListWindow` in the orchestrator; this hook's own movement rows (bottom of
  // `SHORTCUT_ROWS`) only take over once a `B` jump has engaged `jump.active`. Otherwise this
  // hook handles only view-local keys.
  readonly beginRemove: (ticket: Ticket) => void;
  readonly markCurrent: (sprint: Sprint) => void;
  readonly handleEdit: () => void;
  readonly handlePublish: (ticket: Ticket) => void;
  readonly handleUnblock: (task: Task) => void;
  readonly openEvaluation: (task: Task) => void;
  /**
   * Re-read the sprint bundle from disk. Mirrors `sprints-view.tsx`'s `r` — the fix for the
   * conflict toast's "then u again here" instruction: this view never polls, so an out-of-process
   * `ralphctl sprint reopen` (or any other external mutation) is invisible here until something
   * re-triggers `useSprintBundle`'s loader. `r` is that trigger.
   */
  readonly reloadSprint: () => void;
}

/** One keymap row — `guard` gates whether `key` fires in the current state; `action` runs on a match. */
interface ShortcutRow {
  readonly key: (input: string, keyEvent: Key) => boolean;
  readonly guard: (args: SprintDetailShortcutArgs, sprint: Sprint) => boolean;
  readonly action: (args: SprintDetailShortcutArgs, sprint: Sprint) => void;
}

/** Item under the cursor in the flat focus list, clamped to the last entry when the cursor has
 * drifted past the end (e.g. the list just shrank). `undefined` for an empty list. */
const focusedItem = (args: SprintDetailShortcutArgs): FocusItem | undefined =>
  args.focusList[Math.min(args.cursorIdx, args.focusList.length - 1)];

/**
 * The sprint-detail keymap, in declaration order — first row whose `key` AND `guard` both match
 * wins. Mirrors the original inline `if (input === X && <guard>)` chain exactly; every row here
 * is that same shape, just data instead of code.
 */
const SHORTCUT_ROWS: readonly ShortcutRow[] = [
  {
    // Esc/q collapses every expanded card in one action; falls through to global pop otherwise.
    key: (input, keyEvent) => keyEvent.escape || input === 'q',
    guard: (args) => args.inDetail,
    action: (args) => args.closeAllExpanded(),
  },
  {
    key: (input) => input === 'a',
    guard: (args) => args.ticketsEditable,
    action: (args, sprint) => args.openAddTicket(sprint.id),
  },
  {
    key: (input) => input === 'e',
    guard: (args) => args.canEdit,
    action: (args) => args.handleEdit(),
  },
  {
    // Explicit "make this sprint current". Replaces the prior silent auto-sync on mount — the
    // user now opts in. No-op if already current so re-pressing doesn't churn feedback.
    key: (input) => input === 'm',
    guard: (args) => !args.isCurrent,
    action: (args, sprint) => args.markCurrent(sprint),
  },
  {
    // `n` pressed here should open Flows for THIS sprint, so reseat the
    // selection onto the viewed sprint before the navigation lands. The actual route push is
    // owned by the GLOBAL `n` handler (use-global-keys), which processes the same keystroke —
    // this hook only fixes up the selection, so the two handlers compose instead of
    // double-pushing the Flows view.
    key: (input) => input === 'n',
    guard: (args) => !args.isCurrent,
    action: (args, sprint) => args.markCurrent(sprint),
  },
  {
    // ↑/↓/j/k/PgUp/PgDn/Home/End are handled by `useListWindow` in the orchestrator — no
    // moveCursor calls here. We only handle view-local keys in this table.
    key: (input, keyEvent) => keyEvent.return || input === 'o',
    guard: (args) => args.focusList.length > 0,
    action: (args) => {
      const target = focusedItem(args);
      if (target === undefined) return;
      const targetId = target.kind === 'ticket' ? String(target.ticket.id) : String(target.task.id);
      args.toggleExpand(targetId);
    },
  },
  {
    key: (input) => input === 'd',
    guard: (args) => args.ticketsEditable,
    action: (args) => {
      const focused = focusedItem(args);
      if (focused?.kind === 'ticket') args.beginRemove(focused.ticket);
    },
  },
  {
    // `p` is unused globally (`P` is pick-project) and unused elsewhere in this view. Fires
    // on any focused ticket row of an open sprint — draft or not — so the comment path is
    // reachable after the sprint leaves draft; inert once `done` (done sprints are immutable).
    // Asks first and names the target; the tracker is visible to the whole team.
    key: (input) => input === 'p',
    guard: (args, sprint) => sprint.status !== 'done' && focusedItem(args)?.kind === 'ticket',
    action: (args) => {
      const focused = focusedItem(args);
      if (focused?.kind === 'ticket') args.handlePublish(focused.ticket);
    },
  },
  {
    key: (input) => input === 'u',
    guard: (args) => args.focusedStuckTask !== undefined,
    action: (args) => args.handleUnblock(args.focusedStuckTask!),
  },
  {
    // Always available, like `sprints-view.tsx`'s `r` — re-fetches the sprint bundle so an
    // out-of-process mutation (e.g. `ralphctl sprint reopen`) becomes visible here without
    // leaving and re-entering the view.
    key: (input) => input === 'r',
    guard: () => true,
    action: (args) => args.reloadSprint(),
  },
  {
    // Uppercase `B` — lowercase `b` is the GLOBAL banner toggle (`use-global-keys.ts`), so the
    // shifted variant is deliberate, not a typo. Jumps the flat cursor straight to the next
    // blocked task (wrapping), so the operator never has to arrow-key blind past a long ticket +
    // task list to reach a row the header already told them is blocked.
    key: (input) => input === 'B',
    guard: (args) => args.jump.available,
    action: (args) => args.jump.jumpToNextBlocked(),
  },
  {
    // `v` opens the focused task's evaluation verdict. Ticket rows and tasks that never reached
    // the evaluator fall through the guard, so the key stays inert rather than opening an empty
    // overlay. CLOSING is global (`use-global-keys`) — this hook is muted by `modalOpen` the
    // moment the overlay opens, which is exactly what keeps the two halves from fighting.
    key: (input) => input === 'v',
    guard: (args) => args.focusedEvaluatedTask !== undefined,
    action: (args) => args.openEvaluation(args.focusedEvaluatedTask!),
  },
  // The six rows below only ever fire once a `B` jump has engaged `jump.active` — until then
  // ↑/↓/j/k/PgUp/PgDn/Home/End stay owned entirely by `useListWindow` in the orchestrator, same
  // as always. `useListWindow`'s cursor is paused (not unmounted) the moment a jump engages (see
  // `detail-body.tsx`'s `useFocusModel`), so these never double-handle a keypress against it.
  {
    key: (input, keyEvent) => keyEvent.upArrow || input === 'k',
    guard: (args) => args.jump.active,
    action: (args) => args.jump.moveBy(-1),
  },
  {
    key: (input, keyEvent) => keyEvent.downArrow || input === 'j',
    guard: (args) => args.jump.active,
    action: (args) => args.jump.moveBy(1),
  },
  {
    key: (_input, keyEvent) => keyEvent.pageUp,
    guard: (args) => args.jump.active,
    action: (args) => args.jump.moveBy(-args.jump.pageSize),
  },
  {
    key: (_input, keyEvent) => keyEvent.pageDown,
    guard: (args) => args.jump.active,
    action: (args) => args.jump.moveBy(args.jump.pageSize),
  },
  {
    key: (_input, keyEvent) => keyEvent.home,
    guard: (args) => args.jump.active,
    action: (args) => args.jump.moveToEdge('start'),
  },
  {
    key: (_input, keyEvent) => keyEvent.end,
    guard: (args) => args.jump.active,
    action: (args) => args.jump.moveToEdge('end'),
  },
];

export const useSprintDetailShortcuts = (args: SprintDetailShortcutArgs): void => {
  useInput((input, key) => {
    if (args.modalOpen || args.confirmActive || args.sprint === undefined) return;
    const sprint = args.sprint;
    const row = SHORTCUT_ROWS.find((r) => r.key(input, key) && r.guard(args, sprint));
    row?.action(args, sprint);
  });
};
