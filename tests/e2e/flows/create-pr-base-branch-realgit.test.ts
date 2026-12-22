/** Create PR against a real origin: whatever the trunk is called, its tip must never move. */

import { afterEach, describe, expect, it } from 'vitest';
import { Result } from '@src/domain/result.ts';
import type { PullRequestCreator, PullRequestCreatorInput } from '@src/business/scm/pull-request-creator.ts';
import type { SprintRepository } from '@src/domain/repository/sprint/sprint-repository.ts';
import { createSprintExecution, setExecutionBranch } from '@src/domain/entity/sprint-execution.ts';
import { createGitRunner } from '@src/integration/io/git-runner.ts';
import { createInMemoryEventBus } from '@src/integration/observability/in-memory-event-bus.ts';
import { createCreatePrFlow } from '@src/application/flows/create-pr/flow.ts';
import type { CreatePrDeps } from '@src/application/flows/create-pr/deps.ts';
import { generateBranchName } from '@src/integration/io/branch-name.ts';
import { absolutePath, FIXED_LATER, makeReviewSprint } from '@tests/fixtures/domain.ts';
import { inMemoryExecutionRepo } from '@tests/fixtures/in-memory-repos.ts';
import { createOriginRepo, type OriginRepo } from '@tests/fixtures/origin-repo.ts';

const sprint = makeReviewSprint();
const OWN_BRANCH = generateBranchName(String(sprint.slug), String(sprint.id));

interface Outcome {
  /** The refusal, or '' when the pull request was opened. */
  readonly refusal: string;
  readonly opened: readonly PullRequestCreatorInput[];
}

const createPr = async (
  repo: OriginRepo,
  opts: { readonly stored: string; readonly base?: string | undefined }
): Promise<Outcome> => {
  const opened: PullRequestCreatorInput[] = [];
  const pullRequestCreator: PullRequestCreator = async (input) => {
    opened.push(input);
    return Result.ok({ url: 'https://github.com/o/r/pull/1', platform: 'github' });
  };
  const execution = setExecutionBranch(createSprintExecution({ sprintId: sprint.id }), opts.stored);
  const flow = createCreatePrFlow(
    {
      sprintRepo: { findById: async () => Result.ok(sprint) } as unknown as SprintRepository,
      sprintExecutionRepo: inMemoryExecutionRepo(execution).repo,
      taskRepo: { findBySprintId: async () => Result.ok([]) },
      pullRequestCreator,
      gitRunner: createGitRunner(),
      eventBus: createInMemoryEventBus(),
      clock: () => FIXED_LATER,
    } as unknown as CreatePrDeps,
    { useAi: false }
  );
  const result = await flow.execute({
    input: {
      sprintId: sprint.id,
      cwd: repo.cwd,
      sprintDir: absolutePath('/tmp/sprint-dir'),
      ...('base' in opts ? (opts.base !== undefined ? { base: opts.base } : {}) : { base: 'main' }),
      draft: false,
    },
  });
  return { refusal: result.ok ? '' : result.error.error.message, opened };
};

describe('create-pr against a real origin', () => {
  let repo: OriginRepo;
  afterEach(async () => repo.cleanup());

  it.each(['main', 'master', 'develop', 'trunk'])(
    'never pushes a sprint that stayed on the trunk "%s"',
    async (trunk) => {
      repo = await createOriginRepo(trunk);
      repo.commit('ai work');

      const { refusal, opened } = await createPr(repo, { stored: '' });

      expect(repo.originLog(trunk)).toEqual(['seed']);
      expect(opened).toHaveLength(0);
      expect(refusal).toContain(`git switch -c ${OWN_BRANCH}`);
      expect(refusal).toContain(`on ${trunk}`);
    }
  );

  it.each(['main', 'develop'])('never pushes a sprint branch that was typed as the trunk "%s"', async (trunk) => {
    repo = await createOriginRepo(trunk);
    repo.commit('ai work');

    const { refusal, opened } = await createPr(repo, { stored: trunk });

    expect(repo.originLog(trunk)).toEqual(['seed']);
    expect(opened).toHaveLength(0);
    expect(refusal).toContain(`git switch -c ${OWN_BRANCH}`);
  });

  it.each(['main', 'develop'])(
    'opens against the default branch "%s" of origin when no base is named',
    async (trunk) => {
      repo = await createOriginRepo(trunk);
      repo.git('switch', '-q', '-c', 'feature/x');
      repo.commit('ai work');

      const { refusal, opened } = await createPr(repo, { stored: 'feature/x', base: undefined });

      expect(refusal).toBe('');
      expect(opened.map((o) => o.base)).toEqual([trunk]);
    }
  );

  it('lets a named base win over the default branch', async () => {
    repo = await createOriginRepo('develop');
    repo.git('switch', '-q', '-c', 'feature/x');

    const { opened } = await createPr(repo, { stored: 'feature/x', base: 'release/2' });

    expect(opened.map((o) => o.base)).toEqual(['release/2']);
  });

  it('refuses main and master even when the default branch is another one', async () => {
    repo = await createOriginRepo('develop');
    repo.git('switch', '-q', '-c', 'main');
    repo.commit('ai work');

    const { refusal } = await createPr(repo, { stored: '', base: 'develop' });

    expect(repo.originLog('main')).toBeUndefined();
    expect(refusal).toContain('on main');
  });

  it('opens the pull request once the command it named has been run', async () => {
    repo = await createOriginRepo('main');
    repo.commit('ai work');
    repo.git('switch', '-q', '-c', OWN_BRANCH);

    const { refusal, opened } = await createPr(repo, { stored: 'main' });

    expect(refusal).toBe('');
    expect(opened.map((o) => o.branch)).toEqual([OWN_BRANCH]);
    expect(repo.originLog(OWN_BRANCH)).toEqual(['ai work', 'seed']);
    expect(repo.originLog('main')).toEqual(['seed']);
  });

  it("refuses a checked-out branch that lacks the work a sprint left on 'main'", async () => {
    repo = await createOriginRepo('main');
    repo.git('switch', '-q', '-c', 'someone-elses');
    repo.git('switch', '-q', 'main');
    repo.commit('ai work');
    repo.git('switch', '-q', 'someone-elses');

    const { refusal } = await createPr(repo, { stored: 'main' });

    expect(repo.originLog('someone-elses')).toBeUndefined();
    expect(refusal).toContain(`git switch -c ${OWN_BRANCH} main`);
  });

  it('pushes a branch that tracks the trunk to its own name, not onto the trunk', async () => {
    repo = await createOriginRepo('main');
    repo.git('switch', '-q', '-c', 'feature/x', '--track', 'origin/main');
    repo.git('config', 'push.default', 'upstream');
    repo.commit('ai work');

    const { refusal } = await createPr(repo, { stored: 'feature/x' });

    expect(refusal).toBe('');
    expect(repo.originLog('main')).toEqual(['seed']);
    expect(repo.originLog('feature/x')).toEqual(['ai work', 'seed']);
  });

  it('pushes nothing when origin cannot be asked for its default branch', async () => {
    repo = await createOriginRepo('develop');
    repo.git('remote', 'set-url', 'origin', '/nowhere/gone.git');
    repo.git('remote', 'set-url', '--push', 'origin', `${String(repo.cwd)}/../origin.git`);
    repo.commit('ai work');

    const { refusal } = await createPr(repo, { stored: '' });

    expect(repo.originLog('develop')).toEqual(['seed']);
    expect(refusal).toContain('default branch');
  });

  it('pushes nothing when origin names no default branch, until the operator names it', async () => {
    repo = await createOriginRepo('develop');
    repo.originGit('symbolic-ref', 'HEAD', 'refs/heads/gone');
    repo.git('switch', '-q', '-c', 'feature/x');
    repo.commit('ai work');

    const refused = await createPr(repo, { stored: 'feature/x', base: 'develop' });
    expect(refused.refusal).toContain('git remote set-head origin');
    expect(repo.originLog('feature/x')).toBeUndefined();

    repo.git('fetch', '-q', 'origin');
    repo.git('remote', 'set-head', 'origin', 'develop');
    expect((await createPr(repo, { stored: 'feature/x', base: 'develop' })).refusal).toBe('');
  });
});
