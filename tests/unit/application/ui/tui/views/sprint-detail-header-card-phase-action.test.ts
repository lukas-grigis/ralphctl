/**
 * Sprint detail's next steps while tasks are blocked. This screen is where an operator decides to
 * close a sprint, so the blocked work, the keys that reach it and the fact that closing asks first
 * all have to be spelled out here, on top of the steps Home and Flows show.
 */

import { describe, expect, it } from 'vitest';
import { sprintNextSteps } from '@src/application/ui/tui/views/sprint-detail-internals/next-step-card.tsx';
import { buildNextSteps, nextStepsInputFromSnapshot } from '@src/application/ui/shared/next-steps.ts';
import { snapshotFromLoadedSprint } from '@src/application/ui/shared/state-snapshot.ts';
import {
  makeActiveSprint,
  makeDoneSprint,
  makeDraftSprint,
  makePendingTicket,
  makePlannedSprint,
  makeReviewSprint,
  makeTodoTask,
} from '@tests/fixtures/domain.ts';
import { markTaskBlocked } from '@src/domain/entity/task-lifecycle.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import type { Task } from '@src/domain/entity/task.ts';

const blockedTask = (name: string, cause: 'own' | 'upstream' = 'own'): Task => {
  const result = markTaskBlocked(makeTodoTask({ name }), `${cause} failure`, cause);
  if (!result.ok) throw new Error(`fixture: ${result.error.message}`);
  return result.value;
};

describe('sprintNextSteps — same steps as Home and Flows', () => {
  const cases: ReadonlyArray<readonly [string, Sprint, readonly Task[]]> = [
    ['draft without tickets', makeDraftSprint(), []],
    ['draft with a pending ticket', { ...makeDraftSprint(), tickets: [makePendingTicket()] } as Sprint, []],
    ['planned', makePlannedSprint(), [makeTodoTask()]],
    ['active', makeActiveSprint(), [makeTodoTask()]],
    ['review', makeReviewSprint(), []],
    ['done', makeDoneSprint(), []],
  ];
  it.each(cases)('%s', (_name, sprint, tasks) => {
    const shared = buildNextSteps(nextStepsInputFromSnapshot(snapshotFromLoadedSprint({ sprint, tasks }))).steps;
    expect(sprintNextSteps(sprint, tasks).steps).toEqual(shared);
  });
});

describe('sprintNextSteps — review phase', () => {
  it('leads with the blocked count and says how to reach it and that closing asks first', () => {
    const { steps, notes } = sprintNextSteps(makeReviewSprint(), [blockedTask('a'), blockedTask('b')]);
    expect(steps[0]).toEqual({ key: 'B', label: 'unblock 2 blocked tasks' });
    expect(notes.join(' ')).toContain('Press B to jump to a blocked task, then u to retry it.');
    expect(notes.join(' ')).toContain('Closing the sprint asks you first');
  });

  it('recommends Review before Create PR and Close sprint when nothing is blocked', () => {
    const { steps, notes } = sprintNextSteps(makeReviewSprint(), []);
    expect(steps.map((s) => s.label)).toEqual(['Review', 'Create PR', 'Close sprint']);
    expect(notes).toEqual([]);
  });

  it('keeps the count of tasks that only wait on another one', () => {
    const { steps } = sprintNextSteps(makeReviewSprint(), [blockedTask('a'), blockedTask('b', 'upstream')]);
    expect(steps[0]?.detail).toBe('1 task to fix, 1 more upstream');
  });
});

describe('sprintNextSteps — active phase', () => {
  it('points at the task list when no task is left to run', () => {
    const { steps } = sprintNextSteps(makeActiveSprint(), []);
    expect(steps).toEqual([{ label: 'check the tasks below', detail: 'no task is left to run' }]);
  });
});

describe('sprintNextSteps — done phase', () => {
  it('tells the operator blocked work is reachable again via reopen, not a dead end', () => {
    const { steps, notes } = sprintNextSteps(makeDoneSprint(), [blockedTask('a')]);
    expect(steps[0]).toEqual({ key: 'B', label: 'unblock 1 blocked task' });
    expect(notes.join(' ')).toContain('That reopens this sprint.');
    expect(notes.join(' ')).not.toContain('is closed');
  });

  it('does not offer a second pull request, and says how to start the next sprint from here', () => {
    const { steps } = sprintNextSteps(makeDoneSprint(), [], 'https://github.com/o/r/pull/7');
    expect(steps).toEqual([{ label: 'create a new sprint', detail: 'press h for Home, then +' }]);
  });

  it('says the sprint is closed when nothing is blocked', () => {
    const { notes } = sprintNextSteps(makeDoneSprint(), []);
    expect(notes).toEqual(['This sprint is closed. Press S to switch to another one.']);
  });
});
