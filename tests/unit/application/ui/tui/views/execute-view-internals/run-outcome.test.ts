import { describe, expect, it } from 'vitest';
import { resultKindOf, runOutcome } from '@src/application/ui/tui/views/execute-view-internals/run-outcome.ts';

const outcome = (over: Partial<Parameters<typeof runOutcome>[0]> = {}): string =>
  runOutcome({ tasksDone: 0, tasksTotal: 0, tasksBlocked: 0, elapsed: '4m', finished: true, ...over });

describe('runOutcome', () => {
  it.each([
    ['a flow without tasks', {}, 'It took 4m.'],
    ['one task', { tasksDone: 1, tasksTotal: 1 }, 'The task is done. It took 4m.'],
    ['every task', { tasksDone: 3, tasksTotal: 3 }, 'All 3 tasks are done. It took 4m.'],
    ['a blocked task', { tasksDone: 2, tasksTotal: 3, tasksBlocked: 1 }, '2 of 3 tasks done, 1 blocked. It took 4m.'],
    ['a run stopped early', { tasksDone: 1, tasksTotal: 3, finished: false }, '1 of 3 tasks done. It ran for 4m.'],
  ])('describes %s', (_name, over, expected) => {
    expect(outcome(over)).toBe(expected);
  });
});

describe('resultKindOf', () => {
  it('does not call a completed run a plain success while tasks are blocked', () => {
    expect(resultKindOf('completed', 0)).toBe('success');
    expect(resultKindOf('completed', 2)).toBe('attention');
    expect(resultKindOf('failed', 2)).toBe('failed');
    expect(resultKindOf('aborted', 0)).toBe('aborted');
  });
});
