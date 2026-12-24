import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { absolutePath } from '@tests/fixtures/domain.ts';

export interface OriginRepo {
  /** Working tree whose `origin` is a local bare repository. */
  readonly cwd: AbsolutePath;
  readonly git: (...args: readonly string[]) => string;
  readonly commit: (message: string) => void;
  /** Subjects of every commit on one origin branch, newest first; `undefined` when origin lacks the branch. */
  readonly originLog: (branch: string) => readonly string[] | undefined;
  /** Runs git inside the bare origin. */
  readonly originGit: (...args: readonly string[]) => string;
  readonly cleanup: () => Promise<void>;
}

const IDENTITY = ['-c', 'user.email=t@ralphctl.test', '-c', 'user.name=t', '-c', 'commit.gpgsign=false'];

const runGit = (cwd: string, args: readonly string[]): string =>
  execFileSync('git', ['-C', cwd, ...IDENTITY, '-c', 'core.hooksPath=/dev/null/nope', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

/**
 * A repository with one commit pushed to `trunk` on a bare origin. It is set up with `remote add`, not
 * a clone, so `refs/remotes/origin/HEAD` is missing the way it is in many real checkouts.
 */
export const createOriginRepo = async (trunk: string): Promise<OriginRepo> => {
  const root = await realpath(await fs.mkdtemp(join(tmpdir(), 'ralphctl-origin-')));
  const bare = join(root, 'origin.git');
  const work = join(root, 'work');
  await fs.mkdir(work);
  runGit(root, ['init', '-q', '--bare', '-b', trunk, bare]);
  runGit(work, ['init', '-q', '-b', trunk]);
  const git = (...args: readonly string[]): string => runGit(work, args);
  const originGit = (...args: readonly string[]): string => runGit(bare, args);
  const commit = (message: string): void => void git('commit', '-q', '--allow-empty', '-m', message);
  commit('seed');
  git('remote', 'add', 'origin', bare);
  git('push', '-q', 'origin', trunk);
  return {
    cwd: absolutePath(work),
    git,
    originGit,
    commit,
    originLog: (branch) => {
      const known = originGit('for-each-ref', '--format=%(refname:short)', `refs/heads/${branch}`).trim();
      if (known === '') return undefined;
      return originGit('log', '--format=%s', branch).trim().split('\n');
    },
    cleanup: () => fs.rm(root, { recursive: true, force: true }),
  };
};
