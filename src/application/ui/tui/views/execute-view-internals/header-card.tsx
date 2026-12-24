/**
 * Header card for the execute view — flow id, elapsed, task counter, optional model lines,
 * and active-task focus row (task index, current substep, gen-eval round). Extracted from
 * the orchestrator so the long JSX block isn't competing for visual attention with the
 * layout / column switching code.
 *
 * Model line semantics (implement runs only): when `generatorModel` / `evaluatorModel` are
 * set on the descriptor the card renders TWO explicit lines — `generator <model> · <effort>`
 * and `evaluator <model> · <effort>` — even when the two models are the same. This gives the
 * operator unambiguous visibility into both roles. The effort suffix is omitted when undefined.
 * Non-implement flows (no gen/eval split) keep a single `model <name>` line if either field
 * happens to be set by their launcher; in practice those flows leave both undefined.
 *
 * Round counter: `TaskBucket.genEvalRound` is monotonic across the whole task (the `rounds/`
 * dir is shared by every attempt), while `genEvalMaxRounds` (`maxTurns`) caps a single attempt.
 * Rendering the raw ratio overshoots on a 2nd+ attempt (e.g. `round 4/3`), so the focus row
 * folds the round into per-attempt coordinates via `resolveAttemptCoords` (which prefers the live
 * tracker-sourced attempt number and falls back to the `perAttemptRound` division heuristic) and
 * shows the attempt counter alongside it (`attempt A/X · round R/maxTurns`) whenever more than one
 * attempt is in play; single-attempt runs keep the bare `round R/maxTurns`.
 */

import React from 'react';
import { Box, Text } from 'ink';
import { Card } from '@src/application/ui/tui/components/card.tsx';
import { FlowProgressStrip } from '@src/application/ui/tui/components/flow-progress-strip.tsx';
import { Spinner } from '@src/application/ui/tui/components/spinner.tsx';
import { glyphs, inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import type { FlowProgress } from '@src/application/ui/tui/runtime/flow-progress.ts';
import type { SessionDescriptor } from '@src/application/ui/tui/runtime/session-manager.ts';
import { resolveAttemptCoords, type TaskBucket } from '@src/application/ui/tui/runtime/bucket-task-signals.ts';
import { contextWindowLabel } from '@src/domain/value/settings-models/context-window.ts';
import { ElapsedLabel } from '@src/application/ui/tui/views/execute-view-internals/elapsed-label.tsx';

interface HeaderCardProps {
  readonly descriptor: SessionDescriptor;
  readonly isRunning: boolean;
  readonly tasksDone: number;
  readonly tasksTotal: number;
  readonly currentTask: TaskBucket | undefined;
  readonly currentTaskIdx: number;
  readonly currentTaskName: string | undefined;
  readonly currentSubStep: string | undefined;
  /** Flow-progress projection — feeds the main-step strip and the failure locator. */
  readonly progress?: FlowProgress | undefined;
  /** Terminal columns; the strip fits itself inside the card's inner width. */
  readonly width?: number | undefined;
  /** Epoch ms the run started waiting on a prompt; set while an operator answer blocks it. */
  readonly waitingSince?: number | undefined;
}

/**
 * Renders the model + effort lines inside the HeaderCard.
 *
 * Implement runs (both `generatorModel` and `evaluatorModel` set): two explicit lines so the
 * operator can clearly see each role, even when generator === evaluator. When the role's provider
 * id is known it renders dim before the model (secondary context) — model stays highlighted.
 *
 *   ↳ generator  github-copilot · claude-opus-4.8 · high
 *   ↳ evaluator  openai-codex · gpt-5.5 · medium
 *
 * Non-implement flows (at most one model set): single `model <name>` line, optionally prefixed
 * with the provider when one is available. When neither model is set: nothing rendered.
 */
const RoleLine = ({
  role,
  provider,
  model,
  effort,
}: {
  readonly role: string;
  readonly provider: string | undefined;
  readonly model: string;
  readonly effort: string | undefined;
}): React.JSX.Element => {
  const ctxWindow = contextWindowLabel(model);
  return (
    <Box>
      <Text dimColor>
        {glyphs.activityArrow} {role}{' '}
      </Text>
      {provider !== undefined && (
        <>
          <Text dimColor>{provider}</Text>
          <Text dimColor> {glyphs.bullet} </Text>
        </>
      )}
      <Text color={inkColors.highlight}>{model}</Text>
      {ctxWindow !== undefined && (
        <>
          <Text dimColor> {glyphs.bullet} </Text>
          <Text dimColor>{ctxWindow}</Text>
        </>
      )}
      {effort !== undefined && (
        <>
          <Text dimColor> {glyphs.bullet} </Text>
          <Text dimColor>{effort}</Text>
        </>
      )}
    </Box>
  );
};

const ModelLines = ({
  generatorModel,
  evaluatorModel,
  generatorProvider,
  evaluatorProvider,
  generatorEffort,
  evaluatorEffort,
}: {
  readonly generatorModel: string | undefined;
  readonly evaluatorModel: string | undefined;
  readonly generatorProvider: string | undefined;
  readonly evaluatorProvider: string | undefined;
  readonly generatorEffort: string | undefined;
  readonly evaluatorEffort: string | undefined;
}): React.JSX.Element | null => {
  // Implement runs: both roles explicitly set — render two labelled lines.
  if (generatorModel !== undefined && evaluatorModel !== undefined) {
    return (
      <Box flexDirection="column">
        <RoleLine role="generator" provider={generatorProvider} model={generatorModel} effort={generatorEffort} />
        <RoleLine role="evaluator" provider={evaluatorProvider} model={evaluatorModel} effort={evaluatorEffort} />
      </Box>
    );
  }

  // Non-implement flows: single model line (whichever is set), with its provider + window when available.
  const model = generatorModel ?? evaluatorModel;
  const provider = generatorProvider ?? evaluatorProvider;
  if (model !== undefined) {
    const ctxWindow = contextWindowLabel(model);
    return (
      <Box>
        <Text dimColor>{glyphs.activityArrow} model </Text>
        {provider !== undefined && (
          <>
            <Text dimColor>{provider}</Text>
            <Text dimColor> {glyphs.bullet} </Text>
          </>
        )}
        <Text color={inkColors.highlight}>{model}</Text>
        {ctxWindow !== undefined && (
          <>
            <Text dimColor> {glyphs.bullet} </Text>
            <Text dimColor>{ctxWindow}</Text>
          </>
        )}
      </Box>
    );
  }

  return null;
};

/** Flow id, elapsed, task counter and the live spinner — the card's always-present first row. */
const SummaryRow = ({
  descriptor,
  isRunning,
  tasksDone,
  tasksTotal,
  waitingSince,
}: {
  readonly descriptor: SessionDescriptor;
  readonly isRunning: boolean;
  readonly tasksDone: number;
  readonly tasksTotal: number;
  readonly waitingSince: number | undefined;
}): React.JSX.Element => (
  <Box>
    <Text dimColor>flow </Text>
    <Text>{descriptor.flowId}</Text>
    <Text dimColor>
      {' '}
      {glyphs.bullet} {waitingSince !== undefined ? 'waiting' : 'elapsed'}{' '}
    </Text>
    <ElapsedLabel
      startedAt={waitingSince ?? descriptor.startedAt}
      finishedAt={waitingSince !== undefined ? undefined : descriptor.finishedAt}
      isRunning={isRunning}
    />
    {tasksTotal > 0 && (
      <>
        <Text dimColor> {glyphs.bullet} tasks </Text>
        {tasksDone === tasksTotal ? (
          <Text color={inkColors.success}>
            {String(tasksDone)}/{String(tasksTotal)}
          </Text>
        ) : (
          <Text>
            {String(tasksDone)}/{String(tasksTotal)}
          </Text>
        )}
      </>
    )}
    {isRunning && waitingSince !== undefined && (
      <Box marginLeft={spacing.indent}>
        <Text color={inkColors.warning} bold>
          {glyphs.warningGlyph} [WAITING]
        </Text>
        <Text dimColor> your answer</Text>
      </Box>
    )}
    {isRunning && waitingSince === undefined && (
      <Box marginLeft={spacing.indent}>
        <Spinner active={isRunning} color={inkColors.info} label="live" />
      </Box>
    )}
  </Box>
);

/**
 * `attempt A/X · round R/maxTurns` chip for the focus row — see the module docstring for why the
 * monotonic round is folded into per-attempt coordinates first. Self-gates on the task having
 * entered a gen-eval round.
 */
const RoundCounter = ({ task }: { readonly task: TaskBucket }): React.JSX.Element | null => {
  if (task.genEvalRound <= 0) return null;
  const maxTurns = task.genEvalMaxRounds;
  const maxAttempts = task.genEvalMaxAttempts;
  const coords = resolveAttemptCoords(task);
  // No attempt-relative coordinates — no live tracker data AND no `maxTurns` cap to fold the
  // monotonic round against — so fall back to the raw round (no `/M`).
  if (coords === undefined) {
    return (
      <>
        <Text dimColor> {glyphs.bullet} round </Text>
        <Text color={inkColors.info}>{String(task.genEvalRound)}</Text>
      </>
    );
  }
  const { attemptN, roundInAttempt } = coords;
  const showAttempt = attemptN > 1 || (maxAttempts !== undefined && maxAttempts > 1);
  return (
    <>
      {showAttempt && (
        <>
          <Text dimColor> {glyphs.bullet} attempt </Text>
          <Text color={inkColors.info}>
            {String(attemptN)}
            {maxAttempts !== undefined ? `/${String(maxAttempts)}` : ''}
          </Text>
          {coords.resumed === true && <Text dimColor> {glyphs.bullet} resumed</Text>}
        </>
      )}
      <Text dimColor> {glyphs.bullet} round </Text>
      <Text color={inkColors.info}>
        {String(roundInAttempt)}
        {maxTurns !== undefined ? `/${String(maxTurns)}` : ''}
      </Text>
    </>
  );
};

/** Active-task focus row — task index, name, current sub-step, round counter. Self-gates. */
const ActiveTaskRow = ({
  currentTask,
  currentTaskIdx,
  currentTaskName,
  currentSubStep,
  failedAt,
  tasksTotal,
}: {
  readonly currentTask: TaskBucket | undefined;
  readonly currentTaskIdx: number;
  readonly currentTaskName: string | undefined;
  readonly currentSubStep: string | undefined;
  /** Label of the step the run failed at; replaces the live step locator once settled. */
  readonly failedAt: string | undefined;
  readonly tasksTotal: number;
}): React.JSX.Element | null => {
  if (currentTask === undefined || currentTaskName === undefined) return null;
  return (
    <Box>
      <Text dimColor>{glyphs.activityArrow} task </Text>
      <Text color={inkColors.info}>
        {String(currentTaskIdx + 1)}/{String(tasksTotal)}
      </Text>
      <Text dimColor> {glyphs.bullet} </Text>
      <Text bold>{currentTaskName}</Text>
      {failedAt !== undefined ? (
        <>
          <Text dimColor> {glyphs.bullet} failed at </Text>
          <Text color={inkColors.error}>{failedAt}</Text>
        </>
      ) : (
        currentSubStep !== undefined && (
          <>
            <Text dimColor> {glyphs.bullet} step </Text>
            <Text color={inkColors.highlight}>{currentSubStep}</Text>
          </>
        )
      )}
      <RoundCounter task={currentTask} />
    </Box>
  );
};

/** Border + padding the card spends on each side of its content. */
const STRIP_CHROME_COLS = 4;

const HeaderCardImpl = ({
  descriptor,
  isRunning,
  tasksDone,
  tasksTotal,
  currentTask,
  currentTaskIdx,
  currentTaskName,
  currentSubStep,
  progress,
  width,
  waitingSince,
}: HeaderCardProps): React.JSX.Element => (
  <Card
    title={isRunning ? descriptor.title : 'Run details'}
    tone={
      isRunning
        ? waitingSince !== undefined
          ? 'warning'
          : 'info'
        : descriptor.status === 'completed'
          ? 'success'
          : 'rule'
    }
  >
    <Box flexDirection="column">
      <SummaryRow
        descriptor={descriptor}
        isRunning={isRunning}
        tasksDone={tasksDone}
        tasksTotal={tasksTotal}
        waitingSince={waitingSince}
      />
      <ModelLines
        generatorModel={descriptor.generatorModel}
        evaluatorModel={descriptor.evaluatorModel}
        generatorProvider={descriptor.generatorProvider}
        evaluatorProvider={descriptor.evaluatorProvider}
        generatorEffort={descriptor.generatorEffort}
        evaluatorEffort={descriptor.evaluatorEffort}
      />
      <FlowProgressStrip progress={progress} width={(width ?? 100) - STRIP_CHROME_COLS} />
      <ActiveTaskRow
        failedAt={!isRunning ? progress?.failure?.label : undefined}
        currentTask={currentTask}
        currentTaskIdx={currentTaskIdx}
        currentTaskName={currentTaskName}
        currentSubStep={currentSubStep}
        tasksTotal={tasksTotal}
      />
    </Box>
  </Card>
);

// Memoized: `elapsed` moved into the self-ticking `<ElapsedLabel>` leaf above, so this card's
// own props are now stable across the 1 Hz clock tick — memo lets React skip re-rendering the
// model lines + task-focus row (and everything ElapsedLabel isn't part of) except when the
// task actually advances.
export const HeaderCard = React.memo(HeaderCardImpl);
