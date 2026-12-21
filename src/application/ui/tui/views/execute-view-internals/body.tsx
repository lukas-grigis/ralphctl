/**
 * Body composition for the execute view — the contents of the running-frame `Box` when no
 * help overlay is mounted. Stitches together the multi-flow strip, baseline-health chip,
 * header card, responsive layout, log section and the cancel-scope overlay; once the run has
 * settled, the result card leads and the header card follows the tasks as run details. Mostly pure presentational — the orchestrator does the data wrangling and just
 * threads the derived values + handlers down — with one exception: it recomputes the header/
 * footer `tasksDone` counter from `bucketed` + `taskState` via `overlayEntityBlockedStatus`
 * rather than trusting the orchestrator's own (trace-only) count, so the counter agrees with
 * what the Tasks panel and sidebar minimap render for a task blocked on its own merits.
 */

import React, { useMemo } from 'react';
import { Box } from 'ink';
import { MultiFlowStrip } from '@src/application/ui/tui/components/multi-flow-strip.tsx';
import { CancelScopeOverlay } from '@src/application/ui/tui/components/cancel-scope-overlay.tsx';
import type { FlowProgress } from '@src/application/ui/tui/runtime/flow-progress.ts';
import type { SessionDescriptor, SessionRecord } from '@src/application/ui/tui/runtime/session-manager.ts';
import type { SprintExecution } from '@src/domain/entity/sprint-execution.ts';
import type { Task } from '@src/domain/entity/task.ts';
import { overlayEntityBlockedStatus } from '@src/application/ui/tui/runtime/bucket-task-signals.ts';
import type { TaskBucket } from '@src/application/ui/tui/runtime/bucket-task-signals.ts';
import { spacing } from '@src/application/ui/tui/theme/tokens.ts';
import type { TokenUsage } from '@src/application/ui/tui/runtime/use-token-usage.ts';

import { HeaderCard } from '@src/application/ui/tui/views/execute-view-internals/header-card.tsx';
import { ExecuteLayout } from '@src/application/ui/tui/views/execute-view-internals/layout.tsx';
import { ImplementLayout } from '@src/application/ui/tui/views/execute-view-internals/implement-layout.tsx';
import { LogPanel } from '@src/application/ui/tui/views/execute-view-internals/log-panel.tsx';
import { RunResult } from '@src/application/ui/tui/views/execute-view-internals/run-result.tsx';
import type { ResponsiveLayout } from '@src/application/ui/tui/views/execute-view-internals/responsive-layout.ts';
import type { BucketedExecution } from '@src/application/ui/tui/runtime/bucket-task-signals.ts';
import type { LogEvent } from '@src/business/observability/events.ts';
import type { NextSteps } from '@src/application/ui/shared/next-steps.ts';

export interface ExecuteBodyProps {
  readonly descriptor: SessionDescriptor;
  /** Flow-progress projection — drives the header strip, the Steps tree and the per-task trees. */
  readonly progress?: FlowProgress | undefined;
  readonly sessionList: readonly SessionRecord[];
  readonly sessionId: string;
  readonly isRunning: boolean;
  readonly now: number;
  readonly elapsed: string;
  readonly layout: ResponsiveLayout;
  readonly termColumns: number;
  /** Bucketed task execution state — feeds the sidebar task-nav list + main area. */
  readonly bucketed: BucketedExecution | undefined;
  readonly executionState: SprintExecution | undefined;
  readonly taskState: readonly Task[] | undefined;
  readonly tokenUsage: TokenUsage | undefined;
  readonly tasksDone: number;
  readonly tasksTotal: number;
  readonly currentTask: TaskBucket | undefined;
  readonly currentTaskIdx: number;
  readonly currentTaskName: string | undefined;
  readonly currentSubStep: string | undefined;
  readonly tasksPanel: React.ReactNode;
  /** `v` handler for the wide layout, which builds its own panel; the narrow `tasksPanel` has it baked in. */
  readonly onOpenEvaluation: (taskId: string) => void;
  readonly logEntries: readonly LogEvent[];
  readonly cancelScopeOpen: boolean;
  /** False while an overlay, prompt or cancel picker is open — gates the wide Tasks panel's keys. */
  readonly tasksInputActive: boolean;
  readonly attemptElapsedMs: number | undefined;
  readonly remainingTaskCount: number;
  readonly onCancelAttempt: () => void;
  readonly onCancelFlow: () => void;
  readonly onDismissCancelScope: () => void;
  /** Settled-run "what next" + post-mortem paths, forwarded verbatim to the {@link RunResult}. */
  readonly nextSteps: NextSteps;
  /** Settled run only: a task card is open below the result. */
  readonly taskOpen?: boolean;
  /** Runs blocked on a prompt → waiting since (epoch ms). */
  readonly awaiting?: ReadonlyMap<string, number>;
}

/** At ≥140 cols the sidebar layout owns the rail / tasks region below the header; narrower falls back to `ExecuteLayout`. */
const MainRegion = ({
  layout,
  descriptor,
  progress,
  isRunning,
  termColumns,
  bucketed,
  tasksInputActive,
  tasksPanel,
  onOpenEvaluation,
  executionState,
  taskState,
  now,
  tokenUsage,
}: ExecuteBodyProps): React.JSX.Element =>
  layout.sidebarLayout ? (
    <ImplementLayout
      layout={layout}
      bucketed={bucketed}
      inputActive={tasksInputActive}
      descriptor={descriptor}
      progress={progress}
      isRunning={isRunning}
      termColumns={termColumns}
      onOpenEvaluation={onOpenEvaluation}
      executionState={executionState}
      taskState={taskState}
      now={now}
      tokenUsage={tokenUsage}
    />
  ) : (
    <ExecuteLayout
      progress={progress}
      isRunning={isRunning}
      termColumns={termColumns}
      flowStepsRows={layout.flowStepsRows}
      compactTwoColumn={layout.compactTwoColumn}
      tasksPanel={tasksPanel}
    />
  );

/**
 * Cancel-scope picker — mounted only while running AND the operator pressed `c`. While mounted it
 * claims keyboard input via its own useInput hook; the surrounding view's `c` handler is gated
 * behind `cancelScopeOpen` so the keystroke isn't consumed twice. Self-gates on both flags.
 */
const CancelScopePicker = ({
  isRunning,
  cancelScopeOpen,
  attemptElapsedMs,
  remainingTaskCount,
  onCancelAttempt,
  onCancelFlow,
  onDismissCancelScope,
}: Pick<
  ExecuteBodyProps,
  | 'isRunning'
  | 'cancelScopeOpen'
  | 'attemptElapsedMs'
  | 'remainingTaskCount'
  | 'onCancelAttempt'
  | 'onCancelFlow'
  | 'onDismissCancelScope'
>): React.JSX.Element | null => {
  if (!isRunning || !cancelScopeOpen) return null;
  return (
    <CancelScopeOverlay
      attemptElapsedMs={attemptElapsedMs}
      remainingTaskCount={remainingTaskCount}
      onCancelAttempt={onCancelAttempt}
      onCancelFlow={onCancelFlow}
      onDismiss={onDismissCancelScope}
    />
  );
};

/**
 * `MainRegion` and `CancelScopePicker` each declare the exact slice of {@link ExecuteBodyProps}
 * they consume, so the whole bag is spread into them rather than re-listing two dozen names here.
 */
export const ExecuteBody = (props: ExecuteBodyProps): React.JSX.Element => {
  const {
    descriptor,
    progress,
    termColumns,
    sessionList,
    sessionId,
    isRunning,
    now,
    elapsed,
    awaiting,
    layout,
    tasksDone,
    tasksTotal,
    bucketed,
    taskState,
    currentTask,
    currentTaskIdx,
    currentTaskName,
    currentSubStep,
    logEntries,
    nextSteps,
    taskOpen = false,
  } = props;
  // `tasksDone` is trace-derived (`use-bucketed-tasks.ts`'s `summariseProgress`) and can undercount
  // a task's own-failure block as a pass — see `overlayEntityBlockedStatus`'s doc for why the trace
  // alone can't tell a self-block from a clean completion. Recompute it here from the same
  // entity-corrected bucket the Tasks panel and sidebar minimap already read, so the header/footer
  // counter never disagrees with what the cards show. `tasksTotal` needs no correction — the
  // overlay only ever changes a task's `status`, never the task count. Falls back to the raw prop
  // when there's no bucket yet, mirroring `summariseProgress`'s own `bucketed?.tasks ?? []`.
  const { done: effectiveTasksDone, blocked: tasksBlocked } = useMemo(() => {
    if (bucketed === undefined) return { done: tasksDone, blocked: 0 };
    const { tasks } = overlayEntityBlockedStatus(bucketed, taskState, isRunning);
    return {
      done: tasks.filter((t) => t.status === 'completed').length,
      blocked: tasks.filter((t) => t.status === 'blocked').length,
    };
  }, [bucketed, taskState, tasksDone, isRunning]);
  const headerCard = (
    <HeaderCard
      descriptor={descriptor}
      isRunning={isRunning}
      tasksDone={effectiveTasksDone}
      tasksTotal={tasksTotal}
      currentTask={currentTask}
      currentTaskIdx={currentTaskIdx}
      currentTaskName={currentTaskName}
      currentSubStep={currentSubStep}
      progress={progress}
      width={termColumns}
      waitingSince={awaiting?.get(sessionId)}
    />
  );
  return (
    <Box flexDirection="column">
      {/* Multi-flow chip strip — renders only when ≥2 sessions are running, so a single-
        flow run pays zero pixels. */}
      <MultiFlowStrip sessions={sessionList} activeId={sessionId} now={now} {...(awaiting ? { awaiting } : {})} />
      {isRunning ? (
        headerCard
      ) : (
        <RunResult
          descriptor={descriptor}
          tasksDone={effectiveTasksDone}
          tasksTotal={tasksTotal}
          tasksBlocked={tasksBlocked}
          elapsed={elapsed}
          taskOpen={taskOpen}
          nextSteps={nextSteps}
        />
      )}

      <MainRegion {...props} />

      {!isRunning && <Box marginTop={spacing.section}>{headerCard}</Box>}

      <LogPanel entries={logEntries} maxRows={layout.logRows} />

      <CancelScopePicker {...props} />
    </Box>
  );
};
