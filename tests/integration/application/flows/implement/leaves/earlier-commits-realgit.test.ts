import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Result } from '@src/domain/result.ts';
import type { Attempt } from '@src/domain/entity/attempt.ts';
import type { InProgressTask } from '@src/domain/entity/task.ts';
import { CommitSha } from '@src/domain/value/commit-sha.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import { createGitRunner } from '@src/integration/io/git-runner.ts';
import { listEarlierCommits } from '@src/application/flows/implement/leaves/_shared/earlier-commits.ts';
import { absolutePath, FIXED_LATER, FIXED_NOW, makeInProgressTaskWithRunningAttempt } from '@tests/fixtures/domain.ts';
import { createFakeProject, type FakeProject } from '@tests/helpers/fake-project.ts';

const failedAttempt = (n: number, sha?: string): Attempt => {
  const parsed = sha === undefined ? undefined : CommitSha.parse(sha);
  if (parsed !== undefined && !parsed.ok) throw new Error('test setup: bad sha');
  return {
    n,
    startedAt: FIXED_NOW,
    status: 'failed',
    finishedAt: FIXED_LATER,
    ...(parsed !== undefined ? { commitSha: parsed.value } : {}),
  };
};
const running = (n: number): Attempt => ({ n, startedAt: FIXED_LATER, status: 'running', finishedAt: null });

describe('listEarlierCommits (real git)', () => {
  let project: FakeProject;
  const git = createGitRunner();

  beforeEach(async () => {
    project = await createFakeProject();
  });
  afterEach(async () => {
    await project.cleanup();
  });

  const commit = async (name: string): Promise<string> => {
    await project.writeFile(name, `${name}\n`);
    await project.git('add', '-A');
    await project.git('commit', '-q', '-m', name);
    return (await project.git('rev-parse', 'HEAD')).trim();
  };
  const list = (task: InProgressTask) => listEarlierCommits(git, absolutePath(project.path), task);

  it("lists this task's commits oldest first, runs before an unblock included, and skips other work", async () => {
    const beforeUnblock = await commit('one.ts');
    await commit('another-task.ts');
    const thisRun = await commit('two.ts');
    const task: InProgressTask = {
      ...makeInProgressTaskWithRunningAttempt(),
      retiredAttempts: [{ attempts: [failedAttempt(1, beforeUnblock), failedAttempt(2)] }],
      attempts: [failedAttempt(1, thisRun), running(2)],
    };
    expect(await list(task)).toEqual([beforeUnblock, thisRun]);
  });

  it('leaves out a commit that is not in the current branch, or no longer exists', async () => {
    const dropped = await commit('dropped.ts');
    await project.git('reset', '-q', '--hard', 'HEAD~1');
    const kept = await commit('kept.ts');
    const task: InProgressTask = {
      ...makeInProgressTaskWithRunningAttempt(),
      attempts: [failedAttempt(1, dropped), failedAttempt(2, 'a'.repeat(40)), failedAttempt(3, kept), running(4)],
    };
    expect(await list(task)).toEqual([kept]);
  });

  it('keeps a recorded commit when git itself cannot run', async () => {
    const sha = 'b'.repeat(40);
    const broken = { run: async () => Result.error(new StorageError({ subCode: 'io', message: 'spawn failed' })) };
    const task: InProgressTask = {
      ...makeInProgressTaskWithRunningAttempt(),
      attempts: [failedAttempt(1, sha), running(2)],
    };
    expect(await listEarlierCommits(broken, absolutePath(project.path), task)).toEqual([sha]);
  });

  it('is empty on a first attempt', async () => {
    expect(await list(makeInProgressTaskWithRunningAttempt())).toEqual([]);
  });
});
