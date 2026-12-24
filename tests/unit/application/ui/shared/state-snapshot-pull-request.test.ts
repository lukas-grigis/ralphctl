/** The snapshot carries the sprint's pull request, and a missing or unreadable execution record never blanks Home. */

import { describe, expect, it } from 'vitest';
import { Result } from '@src/domain/result.ts';
import { recordExecutionPullRequestUrl } from '@src/domain/entity/sprint-execution.ts';
import { loadAppStateSnapshot, type LoadSnapshotDeps } from '@src/application/ui/shared/state-snapshot.ts';
import { makeDoneSprint, makeExecution, makeProject } from '@tests/fixtures/domain.ts';

const project = makeProject();
const sprint = makeDoneSprint();

const load = (findExecution: () => Promise<unknown>) =>
  loadAppStateSnapshot(
    {
      projectRepo: { findById: async () => Result.ok(project), list: async () => Result.ok([project]) },
      sprintRepo: { findById: async () => Result.ok(sprint), list: async () => Result.ok([sprint]) },
      taskRepo: { findBySprintId: async () => Result.ok([]) },
      sprintExecutionRepo: { findById: findExecution },
    } as unknown as LoadSnapshotDeps,
    { projectId: project.id, sprintId: sprint.id }
  );

describe('loadAppStateSnapshot — pull request', () => {
  it('carries the recorded url', async () => {
    const recorded = recordExecutionPullRequestUrl(makeExecution(sprint.id), 'https://github.com/o/r/pull/7');
    const snapshot = await load(async () => recorded);
    expect(snapshot.pullRequestUrl).toBe('https://github.com/o/r/pull/7');
  });

  it('is absent while no pull request is recorded', async () => {
    const snapshot = await load(async () => Result.ok(makeExecution(sprint.id)));
    expect(snapshot).not.toHaveProperty('pullRequestUrl');
  });

  it('still loads the sprint when the execution record cannot be read', async () => {
    const snapshot = await load(() => Promise.reject(new Error('EIO')));
    expect(snapshot.sprint?.id).toBe(sprint.id);
    expect(snapshot).not.toHaveProperty('pullRequestUrl');
  });
});
