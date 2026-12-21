/**
 * Real-git end-to-end tests for work an attempt leaves uncommitted: a commit git cannot make, a usage
 * limit or a cancel that cuts the review short, a generator that dies halfway, a generator that
 * stops to ask a question. Whatever the exit, finished work must stay recoverable, half-finished work
 * must stay off the sprint branch, and a question must reach the operator.
 *
 * What is faked: the AI provider (writes real files into the session cwd), the shell runner and the
 * in-memory repositories. Git is real, on both the serial and the parallel path.
 */
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Result } from '@src/domain/result.ts';
import { AbortError } from '@src/domain/value/error/abort-error.ts';
import { RateLimitError } from '@src/domain/value/error/rate-limit-error.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import { decidePriorWork } from '@src/domain/entity/task-prior-work.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';
import { FIXED_NOW } from '@tests/fixtures/domain.ts';
import {
  append,
  buildHarness,
  commitsOnBranch,
  committedSource,
  type Harness,
  killed,
  PASSED,
  QUESTION,
  SOURCE,
  stashed,
  treeStatus,
  VERIFIED,
  worktreeCount,
} from '@tests/fixtures/implement-realgit.ts';

// Worktrees, hooks and shell fixtures are posix-heavy.
const describePosix = describe.skipIf(process.platform === 'win32');

describePosix('implement — work an attempt leaves uncommitted (real git)', () => {
  let cleanups: Array<() => Promise<void>>;

  beforeEach(() => {
    cleanups = [];
    vi.stubEnv('RALPHCTL_NO_TUI', '1');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const fn of cleanups) await fn().catch(() => undefined);
  });

  describe('parallel: a branch cut short before its commit', () => {
    /** Every `git commit` times out until `repair()`. */
    const brokenCommits = (): { readonly wrapGit: (git: GitRunner) => GitRunner; readonly repair: () => void } => {
      let broken = true;
      return {
        repair: () => {
          broken = false;
        },
        wrapGit: (git) => ({
          run: (cwd, args, opts) =>
            broken && args[0] === 'commit'
              ? Promise.resolve(Result.error(new StorageError({ subCode: 'io', message: 'git timed out' })))
              : git.run(cwd, args, opts),
        }),
      };
    };

    it('a failed commit keeps the finished work in the stash, and the next launch lands it', async () => {
      const commits = brokenCommits();
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 3,
        wrapGit: commits.wrapGit,
        generate: async (cwd, n) => {
          if (n === 1) await append(cwd, 'finished feature\n');
          return VERIFIED;
        },
      });

      await h.launch();

      expect(h.task().status).toBe('in_progress');
      expect(await stashed(h.project)).toStrictEqual([h.blockedKey]);
      expect(await h.project.git('stash', 'show', '-p')).toContain('+finished feature');
      expect(h.task().quarantinedDiff).toMatchObject({ stashMessage: h.blockedKey, entries: 1 });
      expect(await worktreeCount(h.project)).toBe(1);
      expect(await commitsOnBranch(h.project)).toBe(0);

      commits.repair();
      expect(await h.launch()).toBe('completed');

      expect(h.task().status).toBe('done');
      expect(h.task().quarantinedDiff).toBeUndefined();
      expect(await committedSource(h.project)).toBe('base\nfinished feature\n');
      expect(await stashed(h.project)).toStrictEqual([]);
    }, 60_000);

    it('a usage limit during the review keeps the finished work in the stash', async () => {
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 3,
        generate: async (cwd) => {
          await append(cwd, 'finished feature\n');
          await fs.writeFile(join(cwd, 'src', 'new-file.ts'), 'brand new\n');
          return VERIFIED;
        },
        evaluate: async () => new RateLimitError({ subCode: 'spawn-stderr', message: 'usage limit' }),
      });

      await h.launch();

      expect(h.task().status).toBe('in_progress');
      expect(await stashed(h.project)).toStrictEqual([h.blockedKey]);
      expect(await h.project.git('stash', 'show', '-p')).toContain('+finished feature');
      expect(await h.project.git('show', 'stash@{0}^3:src/new-file.ts')).toBe('brand new\n');
      expect(await worktreeCount(h.project)).toBe(1);
    }, 60_000);

    it('a cancel mid-turn keeps what the generator wrote', async () => {
      const handle: { h?: Harness } = {};
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 3,
        generate: async (cwd) => {
          await append(cwd, 'half of it\n');
          handle.h?.abort();
          return new AbortError({ elementName: 'generator', reason: 'cancelled' });
        },
      });
      handle.h = h;

      expect(await h.launch()).toBe('aborted');

      expect(h.task().status).toBe('in_progress');
      expect(await stashed(h.project)).toStrictEqual([h.blockedKey]);
      expect(await h.project.git('stash', 'show', '-p')).toContain('+half of it');
      expect(await worktreeCount(h.project)).toBe(1);
    }, 60_000);

    it('work done after a fresh start is continued, and the older diff stays in the stash', async () => {
      const commits = brokenCommits();
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 3,
        wrapGit: commits.wrapGit,
        seedTask: (task, message) => {
          if (task.status !== 'todo') throw new Error('test setup: expected a todo task');
          return decidePriorWork(task, { choice: 'fresh', stashMessage: message }, FIXED_NOW);
        },
        generate: async (cwd, n) => {
          if (n === 1) await append(cwd, 'second try\n');
          return VERIFIED;
        },
      });
      await h.project.writeFile(SOURCE, 'base\nfirst try\n');
      await h.project.git('stash', 'push', '-u', '-m', h.blockedKey);

      await h.launch();
      expect(await stashed(h.project)).toStrictEqual([h.blockedKey, h.blockedKey]);

      commits.repair();
      expect(await h.launch()).toBe('completed');

      expect(h.task().status).toBe('done');
      expect(await committedSource(h.project)).toBe('base\nsecond try\n');
      expect(await stashed(h.project)).toStrictEqual([h.blockedKey]);
      expect(await h.project.git('stash', 'show', '-p')).toContain('+first try');
    }, 60_000);

    const stashPushFails = (git: GitRunner): GitRunner => ({
      run: (cwd, args, opts) =>
        args[0] === 'stash' && args[1] === 'push'
          ? Promise.resolve(Result.error(new StorageError({ subCode: 'io', message: 'stash refused' })))
          : git.run(cwd, args, opts),
    });

    it('keeps the worktree when the finished work cannot be stashed, and the next launch lands it from there', async () => {
      const commits = brokenCommits();
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 3,
        wrapGit: (git) => stashPushFails(commits.wrapGit(git)),
        generate: async (cwd, n) => {
          if (n === 1) await append(cwd, 'finished feature\n');
          return VERIFIED;
        },
      });

      await h.launch();
      expect(await fs.readFile(join(h.worktree, SOURCE), 'utf8')).toContain('finished feature');

      commits.repair();
      expect(await h.launch()).toBe('completed');
      expect(h.task().status).toBe('done');
      expect(await committedSource(h.project)).toContain('finished feature');
    }, 60_000);

    it('keeps the worktree of a blocked task whose diff cannot be stashed', async () => {
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 3,
        wrapGit: stashPushFails,
        generate: async (cwd) => {
          await append(cwd, 'work so far\n');
          return QUESTION;
        },
      });

      await h.launch();

      expect(h.task().status).toBe('blocked');
      expect(await fs.readFile(join(h.worktree, SOURCE), 'utf8')).toContain('work so far');
    }, 60_000);
  });

  describe.each([
    ['serial', false],
    ['parallel', true],
  ] as const)('%s: a generator that asks a question', (_label, parallel) => {
    it.each([
      ['green', 'fine\n'],
      ['red', 'BROKEN\n'],
    ])(
      'stops after one turn and keeps the question when its edits verify %s',
      async (_outcome, edit) => {
        const h = await buildHarness({
          cleanups,
          parallel,
          maxAttempts: 3,
          generate: async (cwd) => {
            await append(cwd, edit);
            return QUESTION;
          },
          verifies: async (cwd) => !(await fs.readFile(join(cwd, SOURCE), 'utf8')).includes('BROKEN'),
        });

        expect(await h.launch()).toBe('completed');

        expect(h.turns).toStrictEqual({ generator: 1, evaluator: 0 });
        expect(h.task()).toMatchObject({
          status: 'blocked',
          blockedReason: 'need a decision',
          blockCause: 'generator-self-block',
          question: 'Which tenant owns invoices?',
          quarantinedDiff: { stashMessage: h.blockedKey },
        });
        expect(await commitsOnBranch(h.project)).toBe(0);
        expect(await stashed(h.project)).toStrictEqual([h.blockedKey]);
        expect(await h.project.git('stash', 'show', '-p')).toContain(`+${edit.trim()}`);
        expect(await treeStatus(h.project)).toBe('');
      },
      60_000
    );
  });

  describe.each([
    ['serial', false],
    ['parallel', true],
  ] as const)('%s: an AI process that dies', (_label, parallel) => {
    it('never commits what a killed generator left behind', async () => {
      const h = await buildHarness({
        cleanups,
        parallel,
        maxAttempts: 2,
        generate: async (cwd, n) => {
          await append(cwd, `half-${String(n)}\n`);
          return killed();
        },
      });

      expect(await h.launch()).toBe('completed');

      expect(h.turns).toStrictEqual({ generator: 2, evaluator: 0 });
      expect(h.task().status).toBe('blocked');
      expect(await commitsOnBranch(h.project)).toBe(0);
      expect(await treeStatus(h.project)).toBe('');
      // The last attempt's diff sits under the key the task card and an unblock point at.
      expect(await stashed(h.project)).toStrictEqual([h.blockedKey, h.retryKey(1)]);
      expect(h.task().quarantinedDiff).toMatchObject({ stashMessage: h.blockedKey, entries: 1 });
      const last = await h.project.git('stash', 'show', '-p', 'stash@{0}');
      expect(last).toContain('+half-2');
      expect(last).not.toContain('half-1');
    }, 60_000);

    it('starts the retry clean and offers it the set-aside patch', async () => {
      const h = await buildHarness({
        cleanups,
        parallel,
        maxAttempts: 3,
        generate: async (cwd, n) => {
          await append(cwd, `edit-${String(n)}\n`);
          return n === 1 ? killed() : VERIFIED;
        },
      });

      expect(await h.launch()).toBe('completed');

      expect(h.task().status).toBe('done');
      expect(await commitsOnBranch(h.project)).toBe(1);
      expect(await committedSource(h.project)).toBe('base\nedit-2\n');
      expect(await stashed(h.project)).toStrictEqual([h.retryKey(1)]);
      const patch = join(h.sprintDir, 'logs', 'rejected-diff', String(h.task().id), 'attempt-1.patch');
      expect(await fs.readFile(patch, 'utf8')).toContain('+edit-1');
      expect(h.prompts[0]).not.toContain(patch);
      expect(h.prompts[1]).toContain(`git apply "${patch}"`);
      expect(h.prompts[1]).not.toContain("previous attempt's post-task verify failed");
    }, 60_000);

    it('points the blocked task at the diff when the last attempt died and left verify red', async () => {
      const h = await buildHarness({
        cleanups,
        parallel,
        maxAttempts: 1,
        generate: async (cwd) => {
          await append(cwd, 'BROKEN\n');
          return killed();
        },
        verifies: async (cwd) => !(await fs.readFile(join(cwd, SOURCE), 'utf8')).includes('BROKEN'),
      });

      expect(await h.launch()).toBe('completed');

      expect(h.task()).toMatchObject({ status: 'blocked', quarantinedDiff: { stashMessage: h.blockedKey } });
      expect(await stashed(h.project)).toStrictEqual([h.blockedKey]);
      expect(await commitsOnBranch(h.project)).toBe(0);
    }, 60_000);

    it('still commits finished work when only the reviewer died', async () => {
      const h = await buildHarness({
        cleanups,
        parallel,
        maxAttempts: 2,
        generate: async (cwd, n) => {
          if (n === 1) await append(cwd, 'finished feature\n');
          return VERIFIED;
        },
        evaluate: async (_cwd, n) => (n === 1 ? killed() : PASSED),
      });

      expect(await h.launch()).toBe('completed');

      expect(h.task().status).toBe('done');
      expect(await committedSource(h.project)).toBe('base\nfinished feature\n');
      expect(await stashed(h.project)).toStrictEqual([]);
      // The second reviewer starts on a clean tree, so the prompt has to point it at the commit.
      const commit = h.task().attempts[0]?.commitSha;
      expect(h.reviewPrompts[0]).not.toContain('<earlier_commits>\n');
      expect(h.reviewPrompts[1]).toContain(`<earlier_commits>\n- \`${String(commit)}\`\n</earlier_commits>`);
    }, 60_000);
  });
});
