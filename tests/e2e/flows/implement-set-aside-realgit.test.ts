/**
 * Real-git end-to-end tests for work the harness takes out of the tree and later puts back: what a
 * set-aside leaves behind for the next attempt, which stash entry a relaunch restores, and whether the
 * saved work is all of it. The AI provider, the shell runner and the repositories are fakes.
 */
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Result } from '@src/domain/result.ts';
import { AbortError } from '@src/domain/value/error/abort-error.ts';
import { RateLimitError } from '@src/domain/value/error/rate-limit-error.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import { decidePriorWork } from '@src/domain/entity/task-prior-work.ts';
import type { HarnessSignal } from '@src/domain/signal.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';
import { REPRODUCTION_TAMPER_NOTE } from '@src/application/flows/implement/leaves/reproduce.ts';
import { FIXED_NOW } from '@tests/fixtures/domain.ts';
import {
  append,
  buildHarness,
  commitsOnBranch,
  committedSource,
  type Harness,
  HOOK_REJECTS_BADSTYLE,
  installHook,
  killed,
  PASSED,
  QUESTION,
  SOURCE,
  SPRINT_BRANCH,
  stashed,
  treeStatus,
  VERIFIED,
  worktreeCount,
} from '@tests/fixtures/implement-realgit.ts';

// Worktrees, hooks and shell fixtures are posix-heavy.
const describePosix = describe.skipIf(process.platform === 'win32');

const branchFiles = async (h: Harness): Promise<string[]> =>
  (await h.project.git('ls-tree', '-r', '--name-only', SPRINT_BRANCH)).trim().split('\n');

const branches = async (h: Harness): Promise<string[]> =>
  (await h.project.git('for-each-ref', '--format=%(refname:short)', 'refs/heads/')).trim().split('\n');

const usageLimit = (): RateLimitError => new RateLimitError({ subCode: 'spawn-stderr', message: 'usage limit' });

describePosix('implement — work the harness sets aside and restores (real git)', () => {
  let cleanups: Array<() => Promise<void>>;

  beforeEach(() => {
    cleanups = [];
    vi.stubEnv('RALPHCTL_NO_TUI', '1');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const fn of cleanups) await fn().catch(() => undefined);
  });

  describe('a green verify of work that was set aside', () => {
    const sourceIsFixed = async (cwd: string): Promise<boolean> =>
      (await fs.readFile(join(cwd, SOURCE), 'utf8')).includes('fixed');

    it('never stands in for the baseline of the next attempt or the next task', async () => {
      const h = await buildHarness({
        cleanups,
        parallel: false,
        maxAttempts: 2,
        proceedOnRedBaseline: true,
        tasks: [{ name: 'first task' }, { name: 'second task' }],
        files: { 'src/other.ts': 'other\n' },
        verifies: sourceIsFixed,
        generate: async (cwd, _n, name) => {
          if (name === 'first task') await append(cwd, 'fixed badstyle\n');
          else await fs.appendFile(join(cwd, 'src/other.ts'), 'fine\n');
          return VERIFIED;
        },
      });
      await installHook(h.project, HOOK_REJECTS_BADSTYLE);

      await h.launch();

      // Every attempt measures its own red baseline before the AI runs.
      expect(h.verifyRuns.map((r) => r.replace('run-verify:', ''))).toStrictEqual([
        'red',
        'green',
        'red',
        'green',
        'red',
        'red',
      ]);
      const [first, second] = h.tasks();
      expect(first?.attempts.map((a) => a.attribution)).toStrictEqual(['fixed-baseline', 'fixed-baseline']);
      expect(first).toMatchObject({ status: 'blocked', blockCause: 'commit-rejected' });
      expect(second?.attempts.map((a) => a.attribution)).toStrictEqual(['baseline-broken']);
      expect(second?.status).toBe('done');
      expect(await commitsOnBranch(h.project)).toBe(1);
    }, 60_000);

    it.each(['hook', 'crash'] as const)(
      'leaves the retry on the red baseline the operator accepted (%s)',
      async (how) => {
        const h = await buildHarness({
          cleanups,
          parallel: false,
          maxAttempts: 3,
          proceedOnRedBaseline: true,
          verifies: sourceIsFixed,
          generate: async (cwd, n) => {
            await append(cwd, n === 1 ? 'fixed badstyle\n' : `tidy ${String(n)}\n`);
            return how === 'crash' && n === 1 ? killed() : VERIFIED;
          },
        });
        if (how === 'hook') await installHook(h.project, HOOK_REJECTS_BADSTYLE);

        await h.launch();

        expect(h.task().status).toBe('done');
        expect(h.task().attempts.map((a) => a.attribution)).toStrictEqual(['fixed-baseline', 'baseline-broken']);
        expect(await committedSource(h.project)).toBe('base\ntidy 2\n');
      },
      60_000
    );
  });

  describe('work the operator declined', () => {
    it('is never applied again, even when newer unfinished work was restored and needed a retry', async () => {
      let broken = true;
      const failingCommits = (git: GitRunner): GitRunner => ({
        run: (cwd, args, opts) =>
          broken && args[0] === 'commit'
            ? Promise.resolve(Result.error(new StorageError({ subCode: 'io', message: 'timeout' })))
            : git.run(cwd, args, opts),
      });
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 4,
        wrapGit: failingCommits,
        files: { 'src/old.ts': 'old\n' },
        seedTask: (task, message) => {
          if (task.status !== 'todo') throw new Error('test setup: expected a todo task');
          return decidePriorWork(task, { choice: 'fresh', stashMessage: message }, FIXED_NOW);
        },
        generate: async (cwd, n) => {
          if (n === 1) await append(cwd, 'second try\n');
          if (n === 3) await append(cwd, 'third\n');
          return VERIFIED;
        },
        evaluate: async (_cwd, n) => (n === 2 ? killed() : PASSED),
      });
      await h.project.writeFile('src/old.ts', 'old\nDECLINED\n');
      await h.project.git('stash', 'push', '-u', '-m', h.blockedKey);
      const declined = (await h.project.git('rev-parse', 'stash@{0}')).trim();

      await h.launch();
      const saved = (await h.project.git('rev-parse', 'stash@{0}')).trim();
      expect(h.task().quarantinedDiff).toMatchObject({ entry: saved, entries: 2 });

      broken = false;
      await h.launch();

      expect(h.task().status).toBe('done');
      expect(h.task().attempts.map((a) => a.priorWork?.kind)).toStrictEqual(['kept-by-choice', 'restored', undefined]);
      expect(await h.project.git('show', `${SPRINT_BRANCH}:src/old.ts`)).toBe('old\n');
      expect(await committedSource(h.project)).toBe('base\nsecond try\nthird\n');
      expect((await h.project.git('stash', 'list', '--format=%H')).trim()).toBe(declined);
    }, 60_000);

    it('stays pointed at when a cancel comes before the restore, whatever the verify script left behind', async () => {
      const handle: { h?: Harness } = {};
      let cancelInVerify = false;
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 3,
        generate: async (cwd, n) => {
          if (n === 1) await append(cwd, 'first half\n');
          return VERIFIED;
        },
        evaluate: async (_cwd, n) => (n === 1 ? usageLimit() : PASSED),
        verifies: async (cwd) => {
          if (cancelInVerify) {
            await fs.writeFile(join(cwd, 'report.txt'), 'left by verify\n');
            handle.h?.abort();
          }
          return true;
        },
      });
      handle.h = h;
      await h.launch();
      const pointer = h.task().quarantinedDiff;
      expect(pointer).toBeDefined();

      cancelInVerify = true;
      expect(await h.launch()).toBe('aborted');
      expect(h.task().quarantinedDiff).toStrictEqual(pointer);

      cancelInVerify = false;
      await h.launch();
      expect(h.task().status).toBe('done');
      expect(await committedSource(h.project)).toBe('base\nfirst half\n');
    }, 60_000);
  });

  describe('the reproduction test of a bugfix', () => {
    const TEST = 'src/repro.test.ts';
    // The reproduce contract reads the wrapped envelope, not a bare signal array.
    const reproduced = {
      schemaVersion: 1,
      signals: [
        {
          type: 'reproduction',
          testPath: TEST,
          runCommand: 'run-repro',
          observedFailure: 'boom',
          relevantTests: [],
          timestamp: FIXED_NOW,
        },
      ],
    } as unknown as readonly HarnessSignal[];

    /** Turn 1 writes the reproduction; turn 2 is the attempt that gets set aside. */
    const bugfix = (how: 'crash' | 'hook', editsTest = false, parallel = false): Promise<Harness> =>
      buildHarness({
        cleanups,
        parallel,
        maxAttempts: 3,
        tasks: [{ name: 'fix the null pointer crash' }],
        verifies: async (_cwd, command) => command !== 'run-repro',
        generate: async (cwd, n) => {
          if (n === 1) {
            await fs.writeFile(join(cwd, TEST), 'failing\n');
            return reproduced;
          }
          await append(cwd, n === 2 && how === 'hook' ? 'badstyle\n' : `fix ${String(n)}\n`);
          await fs.writeFile(join(cwd, 'src', `helper-${String(n)}.ts`), 'helper\n');
          if (n === 2 && editsTest) await fs.writeFile(join(cwd, TEST), 'weakened\n');
          return n === 2 && how === 'crash' ? killed() : VERIFIED;
        },
      });

    it.each([
      ['crash', false],
      ['hook', false],
      ['crash', true],
      ['hook', true],
    ] as const)(
      'survives a %s (parallel: %s): no tampering claim, and the fix lands with it',
      async (how, parallel) => {
        const h = await bugfix(how, false, parallel);
        if (how === 'hook') await installHook(h.project, HOOK_REJECTS_BADSTYLE);

        expect(await h.launch()).toBe('completed');

        expect(h.task().status).toBe('done');
        expect(h.prompts.at(-1)).toContain(TEST);
        expect(h.reviewPrompts.filter((p) => p.includes(REPRODUCTION_TAMPER_NOTE))).toHaveLength(0);
        expect(await h.project.git('show', `${SPRINT_BRANCH}:${TEST}`)).toBe('failing\n');
        expect(await committedSource(h.project)).toBe('base\nfix 3\n');
        expect(await branchFiles(h)).not.toContain('src/helper-2.ts');
        // The set-aside work is recoverable, and its patch applies next to the test that stayed.
        expect(await stashed(h.project)).toStrictEqual([h.retryKey(1)]);
        const patch = join(h.sprintDir, 'logs', 'rejected-diff', String(h.task().id), 'attempt-1.patch');
        const patched = await fs.readFile(patch, 'utf8');
        expect(patched).toContain('src/helper-2.ts');
        expect(patched).not.toContain(TEST);
      },
      60_000
    );

    it('is forgotten when the set-aside attempt had rewritten it — the retry is not accused of that edit', async () => {
      const h = await bugfix('crash', true);

      expect(await h.launch()).toBe('completed');

      expect(h.task().status).toBe('done');
      expect(h.prompts[1]).toContain(TEST);
      expect(h.prompts.at(-1)).not.toContain(TEST);
      expect(h.reviewPrompts.filter((p) => p.includes(REPRODUCTION_TAMPER_NOTE))).toHaveLength(0);
      expect(await h.project.git('show', `stash@{0}^3:${TEST}`)).toBe('weakened\n');
      expect(await treeStatus(h.project)).toBe('');
    }, 60_000);
  });

  describe('parallel: an attempt that committed before the task was cut short', () => {
    const firstCommitsThen = (cut: { active: boolean }): Promise<Harness> =>
      buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 4,
        generate: async (cwd, n) => {
          if (n === 1) await fs.writeFile(join(cwd, 'src/one.ts'), 'one\n');
          if (n === 2) await append(cwd, 'two\n');
          return VERIFIED;
        },
        evaluate: async (_cwd, n) => (n === 1 ? killed() : cut.active ? usageLimit() : PASSED),
      });

    it('saves the commit with the unfinished work, and the relaunch lands both', async () => {
      const cut = { active: true };
      const h = await firstCommitsThen(cut);

      await h.launch();
      expect(h.task().attempts.map((a) => a.commitSha !== undefined)).toStrictEqual([true, false]);
      expect(h.task().quarantinedDiff).toMatchObject({ entries: 1, stat: { files: 2 } });
      expect(await stashed(h.project)).toStrictEqual([h.blockedKey]);
      expect(await worktreeCount(h.project)).toBe(1);
      // The stash holds all of it, so no second copy is left to be moved aside.
      expect(await branches(h)).toStrictEqual(['main', SPRINT_BRANCH]);

      cut.active = false;
      expect(await h.launch()).toBe('completed');

      expect(h.task().status).toBe('done');
      expect(await committedSource(h.project)).toBe('base\ntwo\n');
      expect(await h.project.git('show', `${SPRINT_BRANCH}:src/one.ts`)).toBe('one\n');
      expect(await stashed(h.project)).toStrictEqual([]);
    }, 60_000);

    it('saves the commit when the cut comes before the next attempt wrote anything', async () => {
      const handle: { h?: Harness } = {};
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 4,
        generate: async (cwd, n) => {
          if (n === 1) await fs.writeFile(join(cwd, 'src/one.ts'), 'one\n');
          if (n !== 2) return VERIFIED;
          handle.h?.abort();
          return new AbortError({ elementName: 'generator', reason: 'cancelled' });
        },
        evaluate: async (_cwd, n) => (n === 1 ? killed() : PASSED),
      });
      handle.h = h;

      expect(await h.launch()).toBe('aborted');
      expect(h.task().quarantinedDiff).toMatchObject({ stat: { files: 1 } });

      expect(await h.launch()).toBe('completed');
      expect(await branchFiles(h)).toContain('src/one.ts');
    }, 60_000);

    it('saves the commit when the task then blocks', async () => {
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 4,
        generate: async (cwd, n) => {
          if (n === 1) await fs.writeFile(join(cwd, 'src/one.ts'), 'one\n');
          if (n === 2) await append(cwd, 'two\n');
          return n === 2 ? QUESTION : VERIFIED;
        },
        evaluate: async () => killed(),
      });

      expect(await h.launch()).toBe('completed');

      expect(h.task()).toMatchObject({ status: 'blocked', quarantinedDiff: { stat: { files: 2 } } });
      expect(await stashed(h.project)).toStrictEqual([h.blockedKey]);
      expect(await branches(h)).toStrictEqual(['main', SPRINT_BRANCH]);
    }, 60_000);

    it('saves what a kept worktree held when the next launch blocks before any turn', async () => {
      let refuse = true;
      let green = true;
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 4,
        verifies: async () => green,
        wrapGit: (git) => ({
          run: (cwd, args, opts) =>
            refuse && args[0] === 'stash' && args[1] === 'push'
              ? Promise.resolve(Result.error(new StorageError({ subCode: 'io', message: 'stash refused' })))
              : git.run(cwd, args, opts),
        }),
        generate: async (cwd) => {
          await append(cwd, 'half\n');
          return usageLimit();
        },
      });
      await h.launch();
      expect(await worktreeCount(h.project)).toBe(2);

      refuse = false;
      green = false;
      await h.launch();

      expect(h.task()).toMatchObject({ status: 'blocked', quarantinedDiff: { stat: { files: 1 } } });
      expect(await stashed(h.project)).toStrictEqual([h.blockedKey]);
      expect(await worktreeCount(h.project)).toBe(1);
    }, 60_000);

    it('keeps the commit on its branch, in an adoptable worktree, when the stash refuses the work', async () => {
      const cut = { active: true };
      let refuse = true;
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 4,
        wrapGit: (git) => ({
          run: (cwd, args, opts) =>
            refuse && args[0] === 'stash' && args[1] === 'push'
              ? Promise.resolve(Result.error(new StorageError({ subCode: 'io', message: 'stash refused' })))
              : git.run(cwd, args, opts),
        }),
        generate: async (cwd, n) => {
          if (n === 1) await fs.writeFile(join(cwd, 'src/one.ts'), 'one\n');
          if (n === 2) await append(cwd, 'two\n');
          return VERIFIED;
        },
        evaluate: async (_cwd, n) => (n === 1 ? killed() : cut.active ? usageLimit() : PASSED),
      });

      await h.launch();
      expect(await worktreeCount(h.project)).toBe(2);

      cut.active = false;
      refuse = false;
      expect(await h.launch()).toBe('completed');
      expect(h.task().status).toBe('done');
      expect(await branchFiles(h)).toContain('src/one.ts');
      expect(await committedSource(h.project)).toBe('base\ntwo\n');
    }, 60_000);
  });
});
