import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createGitRunner } from '@src/integration/io/git-runner.ts';
import { fetchDefaultBranch, readCachedDefaultBranch } from '@src/integration/scm/remote-default-branch.ts';
import { createOriginRepo, type OriginRepo } from '@tests/fixtures/origin-repo.ts';

const git = createGitRunner();

describe('the default branch of origin', () => {
  let repo: OriginRepo;
  beforeEach(async () => {
    repo = await createOriginRepo('release/next');
  });
  afterEach(async () => repo.cleanup());

  it('is asked live, so a checkout without refs/remotes/origin/HEAD still gets it', async () => {
    expect(await readCachedDefaultBranch(git, repo.cwd)).toBeUndefined();

    const asked = await fetchDefaultBranch(git, repo.cwd);
    expect(asked.ok && asked.value).toBe('release/next');
  });

  it('prefers the live answer over an outdated local one', async () => {
    repo.git('push', '-q', 'origin', 'HEAD:refs/heads/trunk');
    repo.git('fetch', '-q', 'origin');
    repo.git('remote', 'set-head', 'origin', 'release/next');
    repo.originGit('symbolic-ref', 'HEAD', 'refs/heads/trunk');

    expect(await readCachedDefaultBranch(git, repo.cwd)).toBe('release/next');
    const asked = await fetchDefaultBranch(git, repo.cwd);
    expect(asked.ok && asked.value).toBe('trunk');
  });

  it('is an error, not a guess, when the repository has no origin', async () => {
    repo.git('remote', 'remove', 'origin');

    const asked = await fetchDefaultBranch(git, repo.cwd);
    expect(!asked.ok && asked.error.message).toContain('Could not ask origin');
  });
});
