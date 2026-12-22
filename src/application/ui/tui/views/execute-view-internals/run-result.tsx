/**
 * What a settled run opens with: the outcome in a sentence and what to do next, first thing under
 * the page title.
 *
 * Row budget: the Execute page yields the page-scroll keys to the Tasks cursor
 * (`ViewShell suppressScrollArrows`), so whatever this card grows by is pushed off the bottom and
 * unreachable by keyboard. It is capped here, at the display boundary only; the full error text
 * stays in the chain log and the post-mortem artifacts the card points at.
 */

import React from 'react';
import { Box } from 'ink';
import { useScrollAnchor } from '@src/application/ui/tui/components/scroll-region.tsx';
import { ResultCard } from '@src/application/ui/tui/components/result-card.tsx';
import type { Field } from '@src/application/ui/tui/components/field-list.tsx';
import { useShortTerminal } from '@src/application/ui/tui/runtime/use-short-terminal.ts';
import { flowIdToTitle } from '@src/application/ui/shared/flow-title.ts';
import { glyphs } from '@src/application/ui/tui/theme/tokens.ts';
import type { SessionDescriptor } from '@src/application/ui/tui/runtime/session-manager.ts';
import type { NextSteps } from '@src/application/ui/shared/next-steps.ts';
import { resultKindOf, runOutcome } from '@src/application/ui/tui/views/execute-view-internals/run-outcome.ts';

interface RunResultProps {
  readonly descriptor: SessionDescriptor;
  readonly tasksDone: number;
  readonly tasksTotal: number;
  readonly tasksBlocked: number;
  readonly elapsed: string;
  /** A task card is open below and holds the scroll position. */
  readonly taskOpen: boolean;
  /** Memoized by the orchestrator, or the `React.memo` below never bails out. */
  readonly nextSteps: NextSteps;
}

/**
 * Caps for the variable-length blocks. The step and artifact tables are bounded by construction;
 * the error message is not, since a provider failure carries a multi-line stderr tail.
 */
const MAX_ERROR_LINES = 3;
const MAX_ERROR_CHARS = 240;
const MAX_NEXT_STEPS = 4;
const MAX_FORENSICS = 5;

/** The char cap bounds Ink's soft wrap, which the line cap alone cannot; a clip is always marked. */
const clipError = (message: string | undefined): string | undefined => {
  if (message === undefined) return undefined;
  const lines = message.split('\n');
  const head = lines.slice(0, MAX_ERROR_LINES).join('\n');
  const body = head.slice(0, MAX_ERROR_CHARS);
  const clipped = lines.length > MAX_ERROR_LINES || head.length > MAX_ERROR_CHARS;
  return clipped ? `${body.trimEnd()}${glyphs.clipEllipsis}` : body;
};

const figuresOf = ({
  descriptor,
  tasksDone,
  tasksTotal,
  elapsed,
}: Pick<RunResultProps, 'descriptor' | 'tasksDone' | 'tasksTotal' | 'elapsed'>): readonly Field[] => [
  { label: 'Status', value: descriptor.status },
  { label: 'Steps', value: String(descriptor.trace.length) },
  ...(tasksTotal > 0 ? [{ label: 'Tasks', value: `${String(tasksDone)}/${String(tasksTotal)}` }] : []),
  { label: 'Elapsed', value: elapsed },
];

const RunResultImpl = ({
  descriptor,
  tasksDone,
  tasksTotal,
  tasksBlocked,
  elapsed,
  taskOpen,
  nextSteps,
}: RunResultProps): React.JSX.Element => {
  // Closing a task card scrolls back up to the result. A zero-height marker, not the card itself: a card taller
  // than the viewport would otherwise scroll the page title away as soon as the run settles.
  const ref = useScrollAnchor(!taskOpen);
  // A short terminal needs these rows for the next steps; the sentence above already says the essentials.
  const fields = useShortTerminal() ? [] : figuresOf({ descriptor, tasksDone, tasksTotal, elapsed });
  const steps = nextSteps.steps.slice(0, MAX_NEXT_STEPS);
  // A step with a key names its own way in; the others are waiting under Home's cursor.
  const startsFromHome = descriptor.status === 'completed' && steps[0] !== undefined && steps[0].key === undefined;
  return (
    <Box flexDirection="column">
      <Box ref={ref} height={0} />
      <ResultCard
        kind={resultKindOf(descriptor.status, tasksBlocked)}
        title={flowIdToTitle(descriptor.flowId)}
        outcome={runOutcome({
          tasksDone,
          tasksTotal,
          tasksBlocked,
          elapsed,
          finished: descriptor.status === 'completed',
        })}
        summary={clipError(descriptor.error?.message)}
        fields={fields}
        nextSteps={steps}
        nextStepsHint={startsFromHome ? 'press ↵ twice for the first one' : undefined}
        forensics={nextSteps.forensics.slice(0, MAX_FORENSICS)}
      />
    </Box>
  );
};

export const RunResult = React.memo(RunResultImpl);
