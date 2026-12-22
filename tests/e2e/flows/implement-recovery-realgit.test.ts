/**
 * Real-git end-to-end tests for a task whose recovery is itself disturbed: the relaunch crashes, goes
 * red or is refused by a hook, git or the task file fails while work is being saved, or best-of-N takes
 * the tree apart. Whatever happens, a task that settles done has all of its work on the sprint branch.
 */
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Result } from '@src/domain/result.ts';
import { RateLimitError } from '@src/domain/value/error/rate-limit-error.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import type { HarnessSignal } from '@src/domain/signal.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';
import { REPRODUCTION_TAMPER_NOTE } from '@src/application/flows/implement/leaves/reproduce.ts';
import { FIXED_NOW } from '@tests/fixtures/domain.ts';
import {
  append,
  buildHarness,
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
  VERIFIED,
  worktreeCount,
} from '@tests/fixtures/implement-realgit.ts';

// Worktrees, hooks and shell fixtures are posix-heavy.
const describePosix = describe.skipIf(process.platform === 'win32');

const ONE = 'src/one.ts';
const TEST = 'src/repro.test.ts';

const branchFiles = async (h: Harness): Promise<string[]> =>
  (await h.project.git('ls-tree', '-r', '--name-only', SPRINT_BRANCH)).trim().split('\n');

const branches = async (h: Harness): Promise<string[]> =>
  (await h.project.git('for-each-ref', '--format=%(refname:short)', 'refs/heads/')).trim().split('\n');

const usageLimit = (): RateLimitError => new RateLimitError({ subCode: 'spawn-stderr', message: 'usage limit' });

const write = (cwd: string, path: string, text: string): Promise<void> => fs.writeFile(join(cwd, path), text);

const exists = (cwd: string, path: string): Promise<boolean> =>
  fs.access(join(cwd, path)).then(
    () => true,
    () => false
  );

const sourceHolds = async (cwd: string, word: string): Promise<boolean> =>
  (await fs.readFile(join(cwd, SOURCE), 'utf8')).includes(word);

const failing =
  (when: (args: readonly string[]) => boolean) =>
  (git: GitRunner): GitRunner => ({
    run: (cwd, args, opts) =>
      when(args)
        ? Promise.resolve(Result.error(new StorageError({ subCode: 'io', message: 'refused by the test' })))
        : git.run(cwd, args, opts),
  });

// The reproduce contract reads the wrapped envelope, not a bare signal array.
const reproduced = (testPath: string): readonly HarnessSignal[] =>
  ({
    schemaVersion: 1,
    signals: [
      {
        type: 'reproduction',
        testPath,
        runCommand: 'run-repro',
        observedFailure: 'boom',
        relevantTests: [],
        timestamp: FIXED_NOW,
      },
    ],
  }) as unknown as readonly HarnessSignal[];

const REJECTED = [
  {
    type: 'evaluation',
    status: 'failed',
    critique: 'still wrong',
    dimensions: ['correctness', 'completeness', 'safety', 'consistency', 'robustness'].map((dimension) => ({
      dimension,
      passed: dimension !== 'correctness',
      finding: dimension === 'correctness' ? 'same problem' : 'ok',
    })),
    timestamp: FIXED_NOW,
  },
] as unknown as readonly HarnessSignal[];

describePosix('implement — a recovery that is itself disturbed (real git)', () => {
  let cleanups: Array<() => Promise<void>>;

  beforeEach(() => {
    cleanups = [];
    vi.stubEnv('RALPHCTL_NO_TUI', '1');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const fn of cleanups) await fn().catch(() => undefined);
  });

  describe('parallel: a verified commit the sprint branch lacks', () => {
    /** Launch 1 commits {@link ONE} and is cut off in its second attempt; `relaunch` scripts every later turn. */
    const cutAfterCommit = (relaunch: (cwd: string, turn: number) => Promise<readonly HarnessSignal[] | DomainError>) =>
      buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 6,
        verifies: async (cwd) => !(await sourceHolds(cwd, 'RED')),
        generate: async (cwd, n) => {
          if (n === 1) {
            await write(cwd, ONE, 'one\n');
            return VERIFIED;
          }
          return n === 2 ? usageLimit() : relaunch(cwd, n - 2);
        },
        evaluate: async (_cwd, n) => (n === 1 ? killed() : PASSED),
      });

    it.each(['crash', 'red verify', 'hook refusal'] as const)(
      'still lands when the relaunched attempt ends in a %s',
      async (how) => {
        const h = await cutAfterCommit(async (cwd, turn) => {
          if (turn > 1) {
            await write(cwd, SOURCE, 'base\nfinished\n');
            return VERIFIED;
          }
          await append(cwd, how === 'red verify' ? 'RED\n' : 'badstyle\n');
          return how === 'crash' ? killed() : VERIFIED;
        });
        await h.launch();
        if (how === 'hook refusal') await installHook(h.project, HOOK_REJECTS_BADSTYLE);

        expect(await h.launch()).toBe('completed');

        expect(h.task().status).toBe('done');
        expect(await branchFiles(h)).toContain(ONE);
        expect(await committedSource(h.project)).toBe('base\nfinished\n');
        expect(h.task().quarantinedDiff).toBeUndefined();
        expect(h.prompts.at(-1)).toContain('<restored_work>');
        expect(h.prompts.at(-1)).not.toContain('.patch');
      },
      60_000
    );

    it('still lands when a third launch has to pick up after the crash', async () => {
      const h = await cutAfterCommit(async (cwd, turn) => {
        if (turn === 1) return killed();
        if (turn === 2) return usageLimit();
        await append(cwd, 'finished\n');
        return VERIFIED;
      });

      await h.launch();
      await h.launch();
      expect(h.task()).toMatchObject({ status: 'in_progress', quarantinedDiff: { stat: { files: 1 } } });
      await h.launch();

      expect(h.task().status).toBe('done');
      expect(await branchFiles(h)).toContain(ONE);
      expect(await stashed(h.project)).toStrictEqual([]);
    }, 60_000);

    it('still lands when the relaunch is killed after the restore and the next one crashes', async () => {
      let removable = true;
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 6,
        // Neither saved nor removed: the worktree a killed process leaves on disk.
        wrapGit: failing((args) => !removable && args[0] === 'stash' && args[1] === 'push'),
        generate: async (cwd, n) => {
          if (n === 1) await write(cwd, ONE, 'one\n');
          if (n === 2 || n === 3) return usageLimit();
          if (n === 4) return killed();
          if (n === 5) await append(cwd, 'finished\n');
          return VERIFIED;
        },
        evaluate: async (_cwd, n) => (n === 1 ? killed() : PASSED),
      });
      await h.launch();
      removable = false;
      await h.launch();
      expect(await worktreeCount(h.project)).toBe(2);
      removable = true;

      await h.launch();

      expect(h.task().status).toBe('done');
      expect(await branchFiles(h)).toContain(ONE);
    }, 60_000);

    it('still lands when the task blocked, the operator continued, and the next attempt crashed', async () => {
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 6,
        generate: async (cwd, n) => {
          if (n === 1) await write(cwd, ONE, 'one\n');
          if (n === 2) return QUESTION;
          if (n === 3) return killed();
          if (n === 4) await append(cwd, 'finished\n');
          return VERIFIED;
        },
        evaluate: async (_cwd, n) => (n === 1 ? killed() : PASSED),
      });
      await h.launch();
      expect(h.task().status).toBe('blocked');
      await h.unblock('continue');

      await h.launch();

      expect(h.task().status).toBe('done');
      expect(await branchFiles(h)).toContain(ONE);
    }, 60_000);

    it('keeps the reproduction with it through a crash', async () => {
      const h = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 6,
        tasks: [{ name: 'fix the null pointer crash' }],
        verifies: async (_cwd, command) => command !== 'run-repro',
        generate: async (cwd, n) => {
          if (n === 1) {
            await write(cwd, TEST, 'failing\n');
            return reproduced(TEST);
          }
          await append(cwd, `fix ${String(n)}\n`);
          return n === 4 ? killed() : VERIFIED;
        },
        evaluate: async (_cwd, n) => (n === 1 ? killed() : n === 2 ? usageLimit() : PASSED),
      });
      await h.launch();
      await h.launch();

      expect(h.task().status).toBe('done');
      expect(await committedSource(h.project)).toBe('base\nfix 2\nfix 3\nfix 4\nfix 5\n');
      expect(await branchFiles(h)).toContain(TEST);
      expect(h.prompts.at(-1)).toContain('run-repro');
      expect(h.reviewPrompts.filter((p) => p.includes(REPRODUCTION_TAMPER_NOTE))).toHaveLength(0);
    }, 60_000);

    it('is not taken apart by best-of-N sampling', async () => {
      const fresh: boolean[] = [];
      const h: Harness = await buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 12,
        bestOfNCandidates: 2,
        verifies: async (cwd) => !(await sourceHolds(cwd, 'RED')),
        generate: async (cwd, n) => {
          if (n === 1) {
            await write(cwd, ONE, 'one\n');
            return VERIFIED;
          }
          if (n === 2) return usageLimit();
          if (h.task().bestOfNGranted !== true) {
            await append(cwd, `RED ${String(n)}\n`);
            return VERIFIED;
          }
          fresh.push(!(await exists(cwd, ONE)));
          // Only a second sample passes, so a run that samples lands the one without the commit.
          await write(cwd, SOURCE, fresh.length === 1 ? 'base\nRED\n' : 'base\ngood\n');
          return VERIFIED;
        },
        evaluate: async (_cwd, n) => (n === 1 ? killed() : h.task().bestOfNGranted === true ? PASSED : REJECTED),
      });
      await h.launch();
      await h.launch();

      expect(h.task()).toMatchObject({ status: 'done', bestOfNGranted: true });
      expect(fresh).not.toContain(true);
      expect(await branchFiles(h)).toContain(ONE);
    }, 90_000);
  });

  describe('best-of-N on a bugfix', () => {
    /** Red until the grant; then candidate `winner` is the only one that passes. */
    const sampled = async (
      winner: 1 | 2,
      touchTest: (cwd: string) => Promise<void> = async () => undefined,
      testPath = TEST
    ): Promise<{ readonly h: Harness; readonly tests: readonly string[] }> => {
      const tests: string[] = [];
      let candidate = 0;
      const h: Harness = await buildHarness({
        cleanups,
        parallel: false,
        maxAttempts: 9,
        bestOfNCandidates: 2,
        tasks: [{ name: 'fix the null pointer crash' }],
        verifies: async (cwd, command) => command !== 'run-repro' && !(await sourceHolds(cwd, 'RED')),
        generate: async (cwd, n) => {
          if (n === 1) {
            await write(cwd, testPath, 'failing\n');
            return reproduced(testPath);
          }
          if (h.task().bestOfNGranted !== true) {
            await append(cwd, `RED ${String(n)}\n`);
            return VERIFIED;
          }
          candidate += 1;
          tests.push(await fs.readFile(join(cwd, testPath), 'utf8').catch(() => 'missing'));
          await append(cwd, candidate === winner ? 'good\n' : 'RED\n');
          await write(cwd, `src/helper-${String(candidate)}.ts`, 'helper\n');
          if (candidate === 1) await touchTest(cwd);
          return VERIFIED;
        },
        evaluate: async () => (h.task().bestOfNGranted === true ? PASSED : REJECTED),
      });
      await h.launch();
      return { h, tests };
    };

    const landsWithTest = async (h: Harness, winner: 1 | 2): Promise<void> => {
      expect(h.task().status).toBe('done');
      expect(await h.project.git('show', `${SPRINT_BRANCH}:${TEST}`)).toBe('failing\n');
      expect(await committedSource(h.project)).toBe('base\ngood\n');
      expect(await branchFiles(h)).toContain(`src/helper-${String(winner)}.ts`);
      expect(await branchFiles(h)).not.toContain(`src/helper-${String(3 - winner)}.ts`);
      expect(h.reviewPrompts.at(-1)).not.toContain(REPRODUCTION_TAMPER_NOTE);
    };

    it.each([1, 2] as const)(
      'gives every candidate the test, and the fix lands with it when candidate %i wins',
      async (winner) => {
        const { h, tests } = await sampled(winner);

        expect(tests).toStrictEqual(['failing\n', 'failing\n']);
        await landsWithTest(h, winner);
        const loser = `candidate-${String(3 - winner)}`;
        const entry = (await stashed(h.project)).findIndex((m) => m.endsWith(loser));
        const held = await h.project.git(
          'stash',
          'show',
          '--include-untracked',
          '--name-only',
          `stash@{${String(entry)}}`
        );
        expect(held).not.toContain(TEST);
      },
      90_000
    );

    it.each([
      ['rewrote', (cwd: string) => write(cwd, TEST, 'weakened\n')],
      ['deleted', (cwd: string) => fs.rm(join(cwd, TEST))],
    ] as const)(
      'puts the test back when a candidate %s it',
      async (_how, touch) => {
        for (const winner of [1, 2] as const) {
          const { h, tests } = await sampled(winner, touch);

          expect(tests).toStrictEqual(['failing\n', 'failing\n']);
          await landsWithTest(h, winner);
        }
      },
      120_000
    );
  });

  it.each([false, true])(
    'keeps only the reproduction test itself, not a file its brackets would match (parallel: %s)',
    async (parallel) => {
      const test = 'src/[id]/a.test.ts';
      const sibling = 'src/i/a.test.ts';
      const h = await buildHarness({
        cleanups,
        parallel,
        maxAttempts: 3,
        tasks: [{ name: 'fix the null pointer crash' }],
        files: { [sibling]: 'sibling\n', 'src/[id]/keep.ts': 'keep\n' },
        verifies: async (_cwd, command) => command !== 'run-repro',
        generate: async (cwd, n) => {
          if (n === 1) {
            await write(cwd, test, 'failing\n');
            return reproduced(test);
          }
          if (n === 2) await fs.appendFile(join(cwd, sibling), 'rejected\n');
          await append(cwd, n === 2 ? 'badstyle\n' : 'fix\n');
          return VERIFIED;
        },
      });
      await installHook(h.project, HOOK_REJECTS_BADSTYLE);

      expect(await h.launch()).toBe('completed');

      expect(h.task().status).toBe('done');
      expect(await h.project.git('show', `${SPRINT_BRANCH}:${test}`)).toBe('failing\n');
      expect(await h.project.git('show', `${SPRINT_BRANCH}:${sibling}`)).toBe('sibling\n');
      expect(await h.project.git('stash', 'show', '--name-only', 'stash@{0}')).toContain(sibling);
    },
    60_000
  );

  describe('parallel: saving the work fails', () => {
    const cutAfterCommit = (
      state: { broken: boolean },
      wrap: Pick<Parameters<typeof buildHarness>[0], 'wrapGit' | 'wrapTaskRepo'>,
      how: 'limit' | 'question' = 'limit'
    ): Promise<Harness> =>
      buildHarness({
        cleanups,
        parallel: true,
        maxAttempts: 4,
        ...wrap,
        generate: async (cwd, n) => {
          if (n === 1) await write(cwd, ONE, 'one\n');
          if (n === 2) await append(cwd, 'two\n');
          return n === 2 && how === 'question' ? QUESTION : VERIFIED;
        },
        evaluate: async (_cwd, n) => (n === 1 ? killed() : state.broken ? usageLimit() : PASSED),
      });

    it.each(['rev-list', 'merge-base', 'update-ref'])(
      'keeps the worktree adoptable when git %s fails, and the relaunch lands all of it',
      async (verb) => {
        const state = { broken: true };
        const h = await cutAfterCommit(state, {
          wrapGit: failing((args) => state.broken && args[0] === verb),
        });

        await h.launch();
        expect(h.task().quarantinedDiff).toBeUndefined();
        expect(await stashed(h.project)).toStrictEqual([]);
        expect(await worktreeCount(h.project)).toBe(2);

        state.broken = false;
        expect(await h.launch()).toBe('completed');
        expect(h.task().status).toBe('done');
        expect(await branchFiles(h)).toContain(ONE);
        expect(await committedSource(h.project)).toBe('base\ntwo\n');
        expect(await branches(h)).toStrictEqual(['main', SPRINT_BRANCH]);
      },
      60_000
    );

    it('keeps the worktree of a blocked task when its commits could not be saved with the rest', async () => {
      const state = { broken: true };
      const h = await cutAfterCommit(state, { wrapGit: failing((args) => args[0] === 'update-ref') }, 'question');

      await h.launch();

      expect(h.task().status).toBe('blocked');
      expect(await worktreeCount(h.project)).toBe(2);
      expect(await fs.readFile(join(h.worktree, SOURCE), 'utf8')).toBe('base\ntwo\n');
      expect(await stashed(h.project)).toStrictEqual([]);
    }, 60_000);

    it('puts the work back and keeps the worktree when the pointer cannot be written', async () => {
      const state = { broken: true };
      const h = await cutAfterCommit(state, {
        wrapTaskRepo: (repo) => ({
          ...repo,
          update: (sprintId, task) =>
            state.broken && task.quarantinedDiff !== undefined
              ? Promise.resolve(Result.error(new StorageError({ subCode: 'io', message: 'ENOSPC' })))
              : repo.update(sprintId, task),
        }),
      });

      await h.launch();
      expect(h.task().quarantinedDiff).toBeUndefined();
      expect(await stashed(h.project)).toStrictEqual([]);
      expect(await worktreeCount(h.project)).toBe(2);
      const status = await h.project.git('-C', h.worktree, 'status', '--porcelain');
      expect(status).toBe(` M ${SOURCE}\n`);

      state.broken = false;
      expect(await h.launch()).toBe('completed');
      expect(h.task().status).toBe('done');
      expect(await branchFiles(h)).toContain(ONE);
      expect(await committedSource(h.project)).toBe('base\ntwo\n');
    }, 60_000);
  });

  describe('parallel: saved work that was not restored yet', () => {
    it.each(['cancel', 'red baseline'] as const)(
      'stays pointed at when an adopted worktree holds only leftovers and the launch ends in a %s',
      async (ending) => {
        const handle: { h?: Harness } = {};
        let mode: 'cut' | 'cancel' | 'red' | 'ok' = 'cut';
        let removable = true;
        const h = await buildHarness({
          cleanups,
          parallel: true,
          maxAttempts: 5,
          wrapGit: failing((args) => !removable && args[0] === 'worktree' && args[1] === 'remove'),
          generate: async (cwd, n) => {
            if (n === 1) await append(cwd, 'first half\n');
            return VERIFIED;
          },
          evaluate: async () => (mode === 'cut' ? usageLimit() : PASSED),
          verifies: async (cwd) => {
            if (mode === 'cancel') {
              await write(cwd, 'report.txt', 'left by verify\n');
              handle.h?.abort();
            }
            return mode !== 'red';
          },
        });
        handle.h = h;
        await h.launch();
        const pointer = h.task().quarantinedDiff;
        expect(pointer?.entry).toBeDefined();

        // The worktree a launch killed during pre-verify leaves behind.
        mode = 'cancel';
        removable = false;
        await h.launch();
        expect(await worktreeCount(h.project)).toBe(2);

        removable = true;
        if (ending === 'red baseline') mode = 'red';
        await h.launch();
        expect(h.task().quarantinedDiff?.entry).toBe(pointer?.entry);
        expect(await worktreeCount(h.project)).toBe(1);

        mode = 'ok';
        if (ending === 'red baseline') await h.unblock('continue');
        await h.launch();
        expect(h.task().status).toBe('done');
        expect(await committedSource(h.project)).toBe('base\nfirst half\n');
        expect(await branchFiles(h)).not.toContain('report.txt');
      },
      60_000
    );
  });

  it.each([true, false])(
    'finds the saved work again when the process dies right before the pop (parallel: %s)',
    async (parallel) => {
      let dying = false;
      const h = await buildHarness({
        cleanups,
        parallel,
        maxAttempts: 5,
        wrapGit: (git) => ({
          run: (cwd, args, opts) => {
            if (dying && args[0] === 'stash' && args[1] === 'pop') throw new Error('killed');
            return git.run(cwd, args, opts);
          },
        }),
        generate: async (cwd, n) => {
          if (n > 1) return VERIFIED;
          await append(cwd, 'first half\n');
          return QUESTION;
        },
      });
      await h.launch();
      await h.unblock('continue');
      dying = true;
      await h.launch().catch(() => undefined);
      dying = false;
      expect(await stashed(h.project)).toStrictEqual([h.blockedKey]);

      await h.launch();

      expect(h.task().status).toBe('done');
      expect(await committedSource(h.project)).toBe('base\nfirst half\n');
      expect(h.task().quarantinedDiff).toBeUndefined();
      expect(await stashed(h.project)).toStrictEqual([]);
    },
    60_000
  );
});
