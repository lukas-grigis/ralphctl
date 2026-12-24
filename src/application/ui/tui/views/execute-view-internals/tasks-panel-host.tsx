/**
 * Adapter that wires the live bucketed-task derivation into the shared `TasksPanel`. Folds
 * five concerns the orchestrator would otherwise carry inline:
 *
 *   - Projects each entity's attempt count / latest commit / median attempt time (`sprintState`) for
 *     the header chips and ETA.
 *   - Translates the `Task.verificationCriteria` array into per-task bullet strings (the
 *     panel renders one criterion per line; audit-[05] says `Task.verificationCriteria`
 *     is the canonical source — never read `done-criteria.md`).
 *   - Forwards optional descriptor maps (`taskNames`, `taskRecovering`) only when present
 *     so the panel's prop diff stays clean.
 *   - Corrects the trace-derived `bucketed` via `overlayEntityBlockedStatus` before it ever
 *     reaches `TasksPanel` — a task blocked on its own merits (budget exhausted, red verify,
 *     generator self-block) traces as a clean `completed` (see `bucket-task-signals.ts`'s module
 *     docstring), so without this the card would show a green check on a task that never finished.
 *   - Wires the `u` unblock affordance: derives `blockedTaskIds` from the same polled entities as
 *     `blockedReasonById`, and builds the `onUnblock` handler over `useUnblockTask` + the run's
 *     own pinned sprint (`descriptor.pinnedSprintId`) so the panel never has to know the use case.
 *     Both are suppressed WHILE THE RUN IS LIVE: the unblock goes through `unblockTaskLocked`, which
 *     takes the sprint-dir lock the run holds for its whole length, so a mid-run press would only
 *     stall ~5s and then fail on contention. The chord re-arms the instant the run settles.
 *   - Swaps the live panel for the collapsed {@link SettledTaskList} once the run has ended, so the
 *     result card above it stays in view; opening a task shows that one task's full card.
 *   - Claims `esc` while the focused card is expanded so the global `router.pop()` stands down and
 *     the panel's own handler collapses the card (`handleEscapeCollapse` in `keymap.ts`).
 *   - Returns `null` when no bucket has been produced yet (early descriptor / no session),
 *     keeping the orchestrator's JSX a single expression.
 */

import { priorWorkNotice, type PriorWorkNotice } from '@src/application/ui/shared/prior-work-copy.ts';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, type DOMElement } from 'ink';
import { useScrollAnchor } from '@src/application/ui/tui/components/scroll-region.tsx';
import { SettledTaskList } from '@src/application/ui/tui/views/execute-view-internals/settled-task-list.tsx';
import { TasksPanel, type TasksPanelProps } from '@src/application/ui/tui/components/tasks-panel.tsx';
import type { BucketedExecution, TaskBucket } from '@src/application/ui/tui/runtime/bucket-task-signals.ts';
import { overlayEntityBlockedStatus } from '@src/application/ui/tui/runtime/bucket-task-signals.ts';
import type { FlowProgress } from '@src/application/ui/tui/runtime/flow-progress.ts';
import type { SessionDescriptor } from '@src/application/ui/tui/runtime/session-manager.ts';
import type { TaskEvaluation } from '@src/application/ui/tui/components/tasks-panel-internals/evaluation-row.tsx';
import { type BlockedTriage, projectTasksSprintState } from '@src/application/ui/tui/components/tasks-projection.ts';
import { useOptionalOverlayState } from '@src/application/ui/tui/runtime/ui-state-context.tsx';
import { useUnblockTask } from '@src/application/ui/tui/runtime/use-unblock-task.ts';
import type { AttemptWarning } from '@src/domain/entity/attempt.ts';
import type { Task } from '@src/domain/entity/task.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import { latestRecordedEvaluation } from '@src/business/task/evaluation-artifact.ts';

/** Stable empty set — never recreated per render while a run is live (see {@link blockedTaskIds}). */
const NO_BLOCKED_TASK_IDS: ReadonlySet<string> = new Set();

/** One-line summary for a flagged completion shown under the task card. Kind-specific prose. */
const warningSummaryFor = (w: AttemptWarning): string => {
  switch (w.kind) {
    case 'budget-exhausted':
      return `done with warning: turn budget exhausted (${String(w.turnsUsed)}/${String(w.turnBudget)} turns)`;
    case 'plateau':
      return w.dimensions.length > 0
        ? `done with warning: evaluator plateaued on ${w.dimensions.join(', ')}`
        : 'done with warning: evaluator plateaued';
    case 'malformed':
      return 'done with warning: evaluator output malformed';
    case 'verify-failed':
      return `done with warning: post-task verify red (${w.exitCode !== null ? `exit ${String(w.exitCode)}` : 'no exit code'})`;
    case 'crashed':
      // A `crashed` warning rides a FAILED (retried) attempt, not a done task's final attempt, so
      // this arm is unreachable through the done-only caller above — present for exhaustiveness.
      return 'retried after a process crash (watchdog/crash)';
  }
};

/** `taskId → verificationCriteria bullets`, one line per criterion. */
const criteriaBulletsByTaskId = (taskState: readonly Task[]): ReadonlyMap<string, readonly string[]> => {
  const byId = new Map<string, readonly string[]>();
  for (const t of taskState) {
    const bullets = t.verificationCriteria.map((c) =>
      c.check === 'auto' && c.command !== undefined
        ? `[${c.id}] auto \`${c.command}\` — ${c.assertion}`
        : `[${c.id}] manual — ${c.assertion}`
    );
    byId.set(String(t.id), bullets);
  }
  return byId;
};

/**
 * `taskId → blockedReason` for blocked tasks, so the panel can render WHY a card blocked. The live
 * TaskBucket status is trace-derived and carries no reason; the reason lives on the polled entity.
 * Undefined when no task is blocked (keeps the panel's prop diff clean).
 */
const blockedReasonsByTaskId = (taskState: readonly Task[]): ReadonlyMap<string, string> | undefined => {
  const byId = new Map<string, string>();
  for (const t of taskState) {
    if (t.status === 'blocked') byId.set(String(t.id), t.blockedReason);
  }
  return byId.size > 0 ? byId : undefined;
};

/** `taskId → rejected-diff notice` for tasks with something to say about it. */
const priorWorkByTaskId = (
  taskState: readonly Task[],
  isRunning: boolean
): ReadonlyMap<string, PriorWorkNotice> | undefined => {
  const byId = new Map<string, PriorWorkNotice>();
  for (const t of taskState) {
    const notice = priorWorkNotice(t, 'execute', { unblockKey: !isRunning });
    if (notice !== undefined) byId.set(String(t.id), notice);
  }
  return byId.size > 0 ? byId : undefined;
};

/**
 * `taskId → structured block triage` for a blocked task whose self-block signal supplied the
 * generator's own question / what-would-unblock-it fields (see `BlockedTask.question` /
 * `.whatUnblocksMe` on the domain entity). Absent for a plain-reason block (upstream cascade,
 * verify-gate red, fold conflict, operator cancel) and for a self-block whose signal omitted them
 * — both fields are optional there too. Undefined when no task has either (clean prop diff).
 */
const blockedTriageByTaskId = (taskState: readonly Task[]): ReadonlyMap<string, BlockedTriage> | undefined => {
  const byId = new Map<string, BlockedTriage>();
  for (const t of taskState) {
    if (t.status !== 'blocked') continue;
    if (t.question === undefined && t.whatUnblocksMe === undefined) continue;
    byId.set(String(t.id), {
      ...(t.question !== undefined ? { question: t.question } : {}),
      ...(t.whatUnblocksMe !== undefined ? { whatUnblocksMe: t.whatUnblocksMe } : {}),
    });
  }
  return byId.size > 0 ? byId : undefined;
};

/**
 * `taskId → one-line summary` for a done task whose FINAL attempt carries a warning. Mirrors the
 * blocked-reason map: the live TaskBucket is trace-derived and carries no warning, so the data
 * comes off the polled entity. Undefined when every done task landed clean (clean prop diff).
 */
const warningSummariesByTaskId = (taskState: readonly Task[]): ReadonlyMap<string, string> | undefined => {
  const byId = new Map<string, string>();
  for (const t of taskState) {
    if (t.status !== 'done') continue;
    const warning = t.attempts[t.attempts.length - 1]?.warning;
    if (warning !== undefined) byId.set(String(t.id), warningSummaryFor(warning));
  }
  return byId.size > 0 ? byId : undefined;
};

/**
 * `taskId → AUTHORITATIVE evaluation verdict`, sourced from the task entity's attempts (keyed by
 * task id, so there is no cross-task / stale-window leak). The card renders THIS verdict — never
 * the timestamp-bucketed signal stream, which mis-attributes evaluator signals under parallel/wave
 * sprints where task windows overlap. We prefer the LAST attempt's evaluation; if the last attempt
 * has none yet, fall back to the most recent attempt that does. Undefined when no task has settled
 * an evaluation (clean prop diff, mirroring the sibling maps).
 */
const evaluationsByTaskId = (taskState: readonly Task[]): ReadonlyMap<string, TaskEvaluation> | undefined => {
  const byId = new Map<string, TaskEvaluation>();
  for (const t of taskState) {
    const latest = latestRecordedEvaluation(t);
    if (latest === undefined) continue;
    byId.set(String(t.id), {
      status: latest.status,
      attemptN: latest.attemptN,
      ...(latest.finishedAt !== undefined ? { finishedAt: latest.finishedAt } : {}),
      // Absent for a legacy row that recorded a verdict but no artifact — the `v` chord still
      // opens, and the overlay degrades to the same one-line verdict the card shows.
      ...(latest.file.length > 0 ? { file: latest.file } : {}),
    });
  }
  return byId.size > 0 ? byId : undefined;
};

/** The panel props read off the polled task entities rather than the trace. */
type EntityPanelProps = Pick<
  TasksPanelProps,
  | 'taskCriteriaById'
  | 'blockedReasonById'
  | 'blockedTriageById'
  | 'warningSummaryById'
  | 'priorWorkById'
  | 'taskEvaluationById'
  | 'sprintState'
>;

/** Every entity-sourced map, with absent ones left out so the panel's prop diff stays clean. */
const entityPanelProps = (taskState: readonly Task[], isRunning: boolean): EntityPanelProps => {
  const blockedReasonById = blockedReasonsByTaskId(taskState);
  const blockedTriageById = blockedTriageByTaskId(taskState);
  const warningSummaryById = warningSummariesByTaskId(taskState);
  const priorWorkById = priorWorkByTaskId(taskState, isRunning);
  const taskEvaluationById = evaluationsByTaskId(taskState);
  return {
    taskCriteriaById: criteriaBulletsByTaskId(taskState),
    sprintState: projectTasksSprintState(taskState),
    ...(blockedReasonById !== undefined ? { blockedReasonById } : {}),
    ...(blockedTriageById !== undefined ? { blockedTriageById } : {}),
    ...(warningSummaryById !== undefined ? { warningSummaryById } : {}),
    ...(priorWorkById !== undefined ? { priorWorkById } : {}),
    ...(taskEvaluationById !== undefined ? { taskEvaluationById } : {}),
  };
};

const NO_ENTITY_PROPS: EntityPanelProps = {};

interface UseUnblockAffordanceInput {
  readonly isRunning: boolean;
  readonly blockedReasonById: ReadonlyMap<string, string> | undefined;
  readonly taskState: readonly Task[] | undefined;
  readonly sprintId: SprintId | undefined;
}

interface UnblockAffordance {
  readonly blockedTaskIds: ReadonlySet<string>;
  readonly onUnblock: (taskId: string) => void;
}

/**
 * The `u` chord's gate + handler, split out of {@link TasksPanelHostImpl} purely to keep that
 * component under the file's per-function line budget — this is the SAME logic, just named.
 *
 * Same entity source as `blockedReasonById` (NOT the live TaskBucket status, which only ever
 * reflects the dependency-gate case) — the `u` chord's gate, so it also reaches a task stuck on
 * its own failure (maxAttempts exhausted / verify failed), not only a dependency block.
 *
 * Forced empty WHILE RUNNING: `unblockTaskLocked` waits on the sprint-dir lock the live run holds,
 * so a mid-run unblock cannot clobber the run's writes but would stall and then fail on contention.
 * Emptying the set here (rather than only guarding `onUnblock`) also keeps the footer/hint contract
 * honest: nothing downstream can treat a live card as unblockable.
 */
const useUnblockAffordance = ({
  isRunning,
  blockedReasonById,
  taskState,
  sprintId,
}: UseUnblockAffordanceInput): UnblockAffordance => {
  const blockedTaskIds = useMemo<ReadonlySet<string>>(
    () => (isRunning ? NO_BLOCKED_TASK_IDS : new Set(blockedReasonById?.keys() ?? [])),
    [isRunning, blockedReasonById]
  );
  const { unblockInSprint } = useUnblockTask();
  const onUnblock = useCallback(
    (taskId: string): void => {
      // Defense in depth — see the sprint-dir lock note above. `TasksPanel` already can't reach
      // this callback for a live run (the set it gates on is empty), but a future caller of
      // `onUnblock` must not be able to bypass the precondition just by not checking.
      if (isRunning || sprintId === undefined) return;
      const target = taskState?.find((t) => String(t.id) === taskId);
      if (target === undefined) return;
      // Fire-and-forget: a stash prompt (if any) rides the prompt queue; the use case logs its own
      // outcome onto the bus the Recent-log panel reads. The 3s poll picks up the revived entity.
      void unblockInSprint(target, sprintId);
    },
    [isRunning, sprintId, taskState, unblockInSprint]
  );
  return { blockedTaskIds, onUnblock };
};

interface TaskCard {
  /** The one task shown in full on a settled run; `undefined` while live or while the list is collapsed. */
  readonly openTask: TaskBucket | undefined;
  readonly collapsed: boolean;
  /** Where the list cursor goes back to after a card closes. */
  readonly lastOpenedId: string | undefined;
  readonly open: (taskId: string) => void;
  readonly onExpandedCardChange: (expanded: boolean) => void;
  readonly cardRef: React.RefObject<DOMElement | null>;
}

/** Which card is open, and the `esc` claim + scroll position that go with it. */
const useTaskCard = (bucketed: BucketedExecution | undefined, isRunning: boolean): TaskCard => {
  // Optional so isolated renders without a provider still work.
  const overlay = useOptionalOverlayState();
  const claimEscape = overlay?.claimEscape;
  const [cardExpanded, setCardExpanded] = useState(false);
  const [openTaskId, setOpenTaskId] = useState<string | undefined>(undefined);
  const [lastOpenedId, setLastOpenedId] = useState<string | undefined>(undefined);

  const openTask = isRunning ? undefined : bucketed?.tasks.find((t) => t.id === openTaskId);
  const collapsed = !isRunning && openTask === undefined && (bucketed?.tasks.length ?? 0) > 0;

  const open = useCallback((taskId: string): void => {
    setOpenTaskId(taskId);
    setLastOpenedId(taskId);
  }, []);
  const onExpandedCardChange = useCallback(
    (expanded: boolean): void => {
      setCardExpanded(expanded);
      if (!isRunning && !expanded) setOpenTaskId(undefined);
    },
    [isRunning]
  );

  // Esc collapses an expanded card instead of popping the route, in every layout.
  const claimsEscape = cardExpanded && !collapsed && bucketed !== undefined;
  useEffect(() => (claimsEscape && claimEscape !== undefined ? claimEscape() : undefined), [claimsEscape, claimEscape]);
  // Waits for the claim, so it registers in the commit where the result card lets go of the anchor.
  const cardRef = useScrollAnchor(openTask !== undefined && overlay?.escapeClaimed === true);

  return { openTask, collapsed, lastOpenedId, open, onExpandedCardChange, cardRef };
};

/** Where the run stopped, else what needs attention, else the last thing done. */
const settledAnchorId = (tasks: readonly TaskBucket[]): string | undefined =>
  (tasks.find((t) => t.status === 'running') ?? tasks.find((t) => t.status === 'blocked') ?? tasks.at(-1))?.id;

export interface TasksPanelHostProps {
  readonly bucketed: BucketedExecution | undefined;
  readonly descriptor: SessionDescriptor;
  readonly isRunning: boolean;
  readonly maxSignalsPerTask: number;
  /** Card-count budget for the windowed Tasks column (from `layout.tasksMaxBlocks`). */
  readonly maxTasks: number;
  /** Row budget for one task's step tree (from `layout.taskStepTreeRows`). */
  readonly maxSubStepsPerTask?: number;
  /** Flow-progress projection — supplies each task's step tree. */
  readonly progress?: FlowProgress | undefined;
  readonly inputActive: boolean;
  readonly now: number;
  readonly taskState: readonly Task[] | undefined;
  /** Optional callback — fired (deduped) when the focused card id changes. See `TasksPanel`. */
  readonly onFocusedCardChange?: (taskId: string | undefined) => void;
  /** Optional `v` handler — opens the evaluation overlay for a card that has a recorded verdict. */
  readonly onOpenEvaluation?: (taskId: string) => void;
}

const TasksPanelHostImpl = ({
  bucketed,
  descriptor,
  isRunning,
  maxSignalsPerTask,
  maxTasks,
  maxSubStepsPerTask,
  progress,
  inputActive,
  now,
  taskState,
  onFocusedCardChange,
  onOpenEvaluation,
}: TasksPanelHostProps): React.JSX.Element | null => {
  const entityProps = useMemo(
    () => (taskState !== undefined ? entityPanelProps(taskState, isRunning) : NO_ENTITY_PROPS),
    [taskState, isRunning]
  );
  // The run's own pinned sprint — same field `execute-view.tsx` reads to scope this session
  // independently of the mutable global selection. Undefined only for a flow launched with no
  // sprint context (e.g. create-sprint), in which case `onUnblock` below is a safe no-op.
  const sprintId = descriptor.pinnedSprintId;
  const { blockedTaskIds, onUnblock } = useUnblockAffordance({
    isRunning,
    blockedReasonById: entityProps.blockedReasonById,
    taskState,
    sprintId,
  });
  // Correct the trace-only blind spot BEFORE anything downstream reads a task's status — see
  // `overlayEntityBlockedStatus`'s doc for why the trace alone can't tell an own-failure block
  // from a clean completion. Stable reference when nothing needed correcting (no blocked entity,
  // or the trace already agrees), so this doesn't defeat `TasksPanel`'s internal memoization.
  const correctedBucketed = useMemo(
    () => (bucketed !== undefined ? overlayEntityBlockedStatus(bucketed, taskState, isRunning) : undefined),
    [bucketed, taskState, isRunning]
  );
  const { openTask, collapsed, lastOpenedId, open, onExpandedCardChange, cardRef } = useTaskCard(
    correctedBucketed,
    isRunning
  );
  if (correctedBucketed === undefined) return null;

  const sharedProps = {
    ...(onFocusedCardChange !== undefined ? { onFocusedCardChange } : {}),
    ...(onOpenEvaluation !== undefined ? { onOpenEvaluation } : {}),
    ...(descriptor.taskNames !== undefined ? { nameById: descriptor.taskNames } : {}),
    ...entityProps,
  };

  if (collapsed) {
    const anchorId = settledAnchorId(correctedBucketed.tasks);
    return (
      <SettledTaskList
        // Remount when a later poll reveals a blocked task, so the cursor lands on it.
        key={anchorId}
        tasks={correctedBucketed.tasks}
        maxRows={maxTasks}
        inputActive={inputActive}
        initialTaskId={lastOpenedId ?? anchorId}
        blockedTaskIds={blockedTaskIds}
        onUnblock={onUnblock}
        onOpen={open}
        {...sharedProps}
      />
    );
  }

  return (
    <Box ref={cardRef} flexDirection="column">
      <TasksPanel
        bucketed={openTask !== undefined ? { ...correctedBucketed, tasks: [openTask] } : correctedBucketed}
        running={isRunning}
        maxSignalsPerTask={maxSignalsPerTask}
        maxTasks={maxTasks}
        inputActive={inputActive}
        nowMs={now}
        blockedTaskIds={blockedTaskIds}
        onUnblock={onUnblock}
        onExpandedCardChange={onExpandedCardChange}
        {...(descriptor.taskRecovering !== undefined ? { recoveringByTaskId: descriptor.taskRecovering } : {})}
        {...sharedProps}
        {...(progress !== undefined && progress.workItems.size > 0 ? { stepTreeByTaskId: progress.workItems } : {})}
        {...(maxSubStepsPerTask !== undefined ? { maxSubStepsPerTask } : {})}
      />
    </Box>
  );
};

// Memoized for hygiene / protection against unrelated-prop churn elsewhere in the tree (e.g. a
// sibling resize or cancel-scope toggle). NOTE: unlike HeaderCard / FlowStepsRail / LogPanel,
// this does NOT skip the 1 Hz tick itself — `now` is a genuine dependency (live per-task
// elapsed time), so TasksPanel is expected to re-render every second while a task is running.
export const TasksPanelHost = React.memo(TasksPanelHostImpl);
