/**
 * Real-git end-to-end tests for the harness's own gates around a commit: verify gates per module, the
 * repository's commit hooks, and how a parallel run ends when one of its tasks fails.
 */
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Result } from '@src/domain/result.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';
import {
  append,
  buildHarness,
  commitsOnBranch,
  committedSource,
  type Harness,
  HOOK_REJECTS_BADSTYLE,
  installHook,
  SPRINT_BRANCH,
  stashed,
  treeStatus,
  VERIFIED,
  worktreeCount,
} from '@tests/fixtures/implement-realgit.ts';

const describePosix = describe.skipIf(process.platform === 'win32');

const PATHS = [
  ['serial', false],
  ['parallel', true],
] as const;

const GATE_A = { pathPrefix: 'packages/a', command: 'gate-a' };
const GATE_B = { pathPrefix: 'packages/b', command: 'gate-b' };
const A = 'packages/a/a.ts';
const B = 'packages/b/b.ts';
const FILES = { [A]: 'RED\n', [B]: 'b\n' };

/** `gate-a` reads module a, `gate-b` module b; the word RED in a module turns its gate red. */
const moduleGates = async (cwd: string, command: string): Promise<boolean> =>
  !(await fs.readFile(join(cwd, command === 'gate-a' ? A : B), 'utf8')).includes('RED');

const write = (cwd: string, path: string, text: string): Promise<void> => fs.writeFile(join(cwd, path), text);

describePosix('implement — gates around a commit (real git)', () => {
  let cleanups: Array<() => Promise<void>>;

  beforeEach(() => {
    cleanups = [];
    vi.stubEnv('RALPHCTL_NO_TUI', '1');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const fn of cleanups) await fn().catch(() => undefined);
  });

  const lastAttempt = (h: Harness) => h.task().attempts.at(-1);

  describe.each(PATHS)('%s: per-module verify gates on a red baseline', (_label, parallel) => {
    const launchWith = async (generate: (cwd: string, n: number) => Promise<void>): Promise<Harness> => {
      const h = await buildHarness({
        cleanups,
        parallel,
        maxAttempts: 2,
        files: FILES,
        gates: [GATE_A, GATE_B],
        proceedOnRedBaseline: true,
        verifies: moduleGates,
        generate: async (cwd, n) => {
          await generate(cwd, n);
          return VERIFIED;
        },
      });
      expect(await h.launch()).toBe('completed');
      return h;
    };

    it('a module that goes from green to red never commits, although another was already red', async () => {
      const h = await launchWith((cwd) => write(cwd, B, 'RED\n'));

      expect(h.task().status).toBe('blocked');
      expect(h.task().attempts.map((a) => a.attribution)).toStrictEqual(['regressed', 'regressed']);
      expect(await commitsOnBranch(h.project)).toBe(0);
      expect(h.prompts[1]).toContain('command: `gate-b`');
    }, 60_000);

    it('a known red module that runs first does not hide the new break', async () => {
      const h = await launchWith(async (cwd, n) => {
        await write(cwd, A, 'RED still\n');
        await write(cwd, B, n === 1 ? 'RED\n' : 'better b\n');
      });

      expect(h.task().attempts.map((a) => a.attribution)).toStrictEqual(['regressed', 'baseline-broken']);
      expect(h.task().status).toBe('done');
      expect(await h.project.git('show', `${SPRINT_BRANCH}:${B}`)).toBe('better b\n');
      // The retry is told which gate it broke, not shown the output of the one that was red all along.
      const feedback = h.prompts[1]?.split('<retry_feedback>\n')[1]?.split('</retry_feedback>')[0];
      expect(feedback).toContain('gate-b FAIL');
      expect(feedback).not.toContain('gate-a');
    }, 60_000);

    it('work in a green module is clean, not a repair of the red one it never ran', async () => {
      const h = await launchWith((cwd) => write(cwd, B, 'better b\n'));

      expect(h.task().status).toBe('done');
      expect(lastAttempt(h)?.attribution).toBe('clean');
    }, 60_000);

    it('a red module that turns green is credited as a repair', async () => {
      const h = await launchWith((cwd) => write(cwd, A, 'fixed\n'));

      expect(h.task().status).toBe('done');
      expect(lastAttempt(h)?.attribution).toBe('fixed-baseline');
    }, 60_000);
  });

  describe.each(PATHS)('%s: a commit hook that rejects the work', (_label, parallel) => {
    const twoTasks = [{ name: 'first task' }, { name: 'second task' }];

    it('tells the retry what the hook said, and the retry lands', async () => {
      const h = await buildHarness({
        cleanups,
        parallel,
        maxAttempts: 3,
        generate: async (cwd, n) => {
          await append(cwd, n === 1 ? 'badstyle feature\n' : 'tidy feature\n');
          return VERIFIED;
        },
      });
      await installHook(h.project, HOOK_REJECTS_BADSTYLE);

      expect(await h.launch()).toBe('completed');

      expect(h.task().status).toBe('done');
      expect(h.task().attempts.map((a) => a.status)).toStrictEqual(['failed', 'verified']);
      expect(await committedSource(h.project)).toBe('base\ntidy feature\n');
      expect(h.prompts[0]).not.toContain('badstyle not allowed');
      expect(h.prompts[1]).toContain('badstyle not allowed');
      const patch = join(h.sprintDir, 'logs', 'rejected-diff', String(h.task().id), 'attempt-1.patch');
      expect(await fs.readFile(patch, 'utf8')).toContain('+badstyle feature');
      expect(h.prompts[1]).toContain(`git apply "${patch}"`);
    }, 60_000);

    it('blocks only that task once its attempts are used up, and keeps its work in the stash', async () => {
      const h = await buildHarness({
        cleanups,
        parallel,
        maxAttempts: 2,
        tasks: twoTasks,
        files: { 'src/other.ts': 'other\n' },
        generate: async (cwd, _n, taskName) => {
          if (taskName === 'first task') await append(cwd, 'badstyle feature\n');
          else await fs.appendFile(join(cwd, 'src/other.ts'), 'fine\n');
          return VERIFIED;
        },
      });
      await installHook(h.project, HOOK_REJECTS_BADSTYLE);

      expect(await h.launch()).toBe('completed');

      const [first, second] = h.tasks();
      expect(first).toMatchObject({ status: 'blocked', blockCause: 'commit-rejected' });
      if (first?.status !== 'blocked') throw new Error('unreachable');
      expect(first.blockedReason).toContain('badstyle not allowed');
      expect(second?.status).toBe('done');
      expect(first.quarantinedDiff).toMatchObject({ stashMessage: h.blockedKey, entries: 1 });
      expect(await stashed(h.project)).toStrictEqual([h.blockedKey, h.retryKey(1)]);
      expect(await commitsOnBranch(h.project)).toBe(1);
      expect(await treeStatus(h.project)).toBe('');
    }, 60_000);
  });

  const commitFails = (git: GitRunner): GitRunner => ({
    run: (cwd, args, opts) =>
      args[0] === 'commit' && String(args[2]).startsWith('first task')
        ? Promise.resolve(Result.error(new StorageError({ subCode: 'io', message: 'git timed out\nmore detail' })))
        : git.run(cwd, args, opts),
  });

  it('serial: a commit that times out still stops the run', async () => {
    const h = await buildHarness({
      cleanups,
      parallel: false,
      maxAttempts: 3,
      tasks: [{ name: 'first task' }, { name: 'second task' }],
      wrapGit: commitFails,
      generate: async (cwd, n) => {
        await append(cwd, `edit ${String(n)}\n`);
        return VERIFIED;
      },
    });

    expect(await h.launch()).toBe('failed');

    expect(h.turns.generator).toBe(1);
    expect(h.tasks().map((t) => t.status)).toStrictEqual(['in_progress', 'todo']);
  }, 60_000);

  it('parallel: a task that fails ends the run as failed, by name, after every independent wave', async () => {
    const h = await buildHarness({
      cleanups,
      parallel: true,
      maxAttempts: 3,
      tasks: [
        { name: 'first task' },
        { name: 'second task' },
        { name: 'needs the first', after: 'first task' },
        { name: 'needs the second', after: 'second task' },
      ],
      wrapGit: commitFails,
      generate: async (cwd, n) => {
        await fs.writeFile(join(cwd, 'src', `new-${String(n)}.ts`), 'new\n');
        return VERIFIED;
      },
    });

    expect(await h.launch()).toBe('failed');

    expect(h.failure()).toBe('Task "first task" failed: git timed out. Also not finished: "needs the first".');
    expect(h.tasks().map((t) => t.status)).toStrictEqual(['in_progress', 'done', 'todo', 'done']);
    expect(await commitsOnBranch(h.project)).toBe(2);
    expect(await worktreeCount(h.project)).toBe(1);
  }, 60_000);
});
