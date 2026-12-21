/**
 * Sprint detail's next-step card for a sprint whose run was cut short. Home counts `todo` plus
 * `in_progress` as work left; the card must give the same advice, and say that a started task is
 * continued rather than begun again.
 */

import { render } from 'ink-testing-library';
import { describe, expect, it } from 'vitest';
import {
  NextStepCard,
  sprintNextSteps,
} from '@src/application/ui/tui/views/sprint-detail-internals/next-step-card.tsx';
import {
  makeActiveSprint,
  makeDoneTask,
  makeInProgressTaskWithRunningAttempt,
  makeTodoTask,
} from '@tests/fixtures/domain.ts';

describe('sprintNextSteps — active sprint task count', () => {
  it('counts in_progress alongside todo as work left', () => {
    const tasks = [makeTodoTask(), makeInProgressTaskWithRunningAttempt(), makeDoneTask()];
    const { steps } = sprintNextSteps(makeActiveSprint(), tasks);
    expect(steps).toEqual([{ flow: 'implement', label: 'Implement', detail: '2 tasks to build and review' }]);
  });

  it('advises Implement when only in_progress tasks remain', () => {
    const tasks = [makeInProgressTaskWithRunningAttempt(), makeDoneTask()];
    const { steps } = sprintNextSteps(makeActiveSprint(), tasks);
    expect(steps).toEqual([{ flow: 'implement', label: 'Implement', detail: '1 task to build and review' }]);
  });

  it('stops advising Implement once no todo and no in_progress tasks remain', () => {
    const { steps } = sprintNextSteps(makeActiveSprint(), [makeDoneTask()]);
    expect(steps.some((s) => s.flow === 'implement')).toBe(false);
  });
});

describe('NextStepCard — started tasks', () => {
  it('says a started task is continued when nothing fresh is queued', () => {
    const tasks = [makeInProgressTaskWithRunningAttempt(), makeDoneTask()];
    const { lastFrame } = render(<NextStepCard sprint={makeActiveSprint()} tasks={tasks} />);
    const frame = lastFrame() ?? '';
    expect(frame).toContain('Implement — 1 task to build and review');
    expect(frame).toContain('1 task already started. Implement continues from there.');
    expect(frame).toContain('n opens Flows');
  });

  it('omits that line when a fresh todo task is queued', () => {
    const tasks = [makeTodoTask(), makeInProgressTaskWithRunningAttempt()];
    const { lastFrame } = render(<NextStepCard sprint={makeActiveSprint()} tasks={tasks} />);
    const frame = lastFrame() ?? '';
    expect(frame).toContain('Implement — 2 tasks to build and review');
    expect(frame).not.toContain('already started');
  });
});
