/** The one sentence a settled run opens with: how much got done and how long it took. */

import { plural } from '@src/application/ui/shared/plural.ts';
import type { ResultKind } from '@src/application/ui/tui/components/result-card.tsx';
import type { RunnerStatus } from '@src/application/chain/run/runner.ts';

export interface RunOutcomeInput {
  readonly tasksDone: number;
  readonly tasksTotal: number;
  readonly tasksBlocked: number;
  readonly elapsed: string;
  /** False for a run that failed or was stopped early. */
  readonly finished: boolean;
}

/** A run that finished but left blocked tasks behind is not a plain success. */
export const resultKindOf = (status: RunnerStatus, tasksBlocked: number): ResultKind => {
  if (status === 'completed') return tasksBlocked > 0 ? 'attention' : 'success';
  return status === 'aborted' ? 'aborted' : 'failed';
};

const tasksSentence = ({ tasksDone, tasksTotal, tasksBlocked }: RunOutcomeInput): string | undefined => {
  if (tasksTotal === 0) return undefined;
  if (tasksDone === tasksTotal)
    return tasksTotal === 1 ? 'The task is done.' : `All ${String(tasksTotal)} tasks are done.`;
  const done = `${String(tasksDone)} of ${plural(tasksTotal, 'task')} done`;
  return tasksBlocked > 0 ? `${done}, ${String(tasksBlocked)} blocked.` : `${done}.`;
};

export const runOutcome = (input: RunOutcomeInput): string =>
  [tasksSentence(input), `${input.finished ? 'It took' : 'It ran for'} ${input.elapsed}.`]
    .filter((s) => s !== undefined)
    .join(' ');
