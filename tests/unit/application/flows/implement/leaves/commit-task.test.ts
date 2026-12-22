import { describe, expect, it } from 'vitest';
import { Result } from '@src/domain/result.ts';
import { createInMemoryEventBus } from '@src/integration/observability/in-memory-event-bus.ts';
import { createEventBusLogger } from '@src/business/observability/event-bus-logger.ts';
import { noopLogger } from '@tests/fixtures/noop-logger.ts';
import { absolutePath, isoTimestamp, makeInProgressTaskWithRunningAttempt } from '@tests/fixtures/domain.ts';
import { SprintId } from '@src/domain/value/id/sprint-id.ts';
import { commitTaskLeaf } from '@src/application/flows/implement/leaves/commit-task.ts';
import {
  GIT_HOOK_TIMEOUT_MS,
  type GitRunner,
  type GitRunOptions,
  type GitRunResult,
} from '@src/integration/io/git-runner.ts';
import type { UpdateTask } from '@src/domain/repository/task/update-task.ts';
import type { ImplementCtx } from '@src/application/flows/implement/ctx.ts';
import type { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { InProgressTask, Task } from '@src/domain/entity/task.ts';

const captureLogEvents = (
  bus: ReturnType<typeof createInMemoryEventBus>
): Array<{ level: string; message: string }> => {
  const captured: Array<{ level: string; message: string }> = [];
  bus.subscribe((e) => {
    if (e.type === 'log') captured.push({ level: e.level, message: e.message });
  });
  return captured;
};

const NOW = isoTimestamp('2026-05-09T10:00:00.000Z');
const CWD = absolutePath('/tmp/repo');

const sprintId = ((): ImplementCtx['sprintId'] => {
  const r = SprintId.parse('0193ed2b-1234-7abc-8def-0123456789ab');
  if (!r.ok) throw new Error('test setup');
  return r.value;
})();

const baseCtx = (task: Task): ImplementCtx => ({
  sprintId,
  currentTask: task,
  currentTaskId: task.id,
  tasks: [task],
});

const scriptedRunner = (
  responses: ReadonlyArray<{ args: readonly string[]; result: Result<GitRunResult, StorageError> }>
): GitRunner => {
  let i = 0;
  return {
    async run(_, args) {
      const next = responses[i++];
      if (next === undefined) throw new Error(`unscripted git ${args.join(' ')}`);
      if (JSON.stringify(next.args) !== JSON.stringify(args)) {
        throw new Error(`expected ${next.args.join(' ')} got ${args.join(' ')}`);
      }
      return next.result;
    },
  };
};

const ok = (stdout = '', exitCode = 0): Result<GitRunResult, StorageError> =>
  Result.ok({ stdout, stderr: '', exitCode });

const fakeRepo = (): UpdateTask & { calls: number } => ({
  calls: 0,
  async update() {
    (this as unknown as { calls: number }).calls += 1;
    return Result.ok(undefined);
  },
});

describe('commitTaskLeaf', () => {
  it('skips when working tree is clean', async () => {
    const repo = fakeRepo();
    const task = makeInProgressTaskWithRunningAttempt();
    const runner = scriptedRunner([{ args: ['status', '--porcelain', '--untracked-files=normal'], result: ok('') }]);
    const leaf = commitTaskLeaf(
      { gitRunner: runner, taskRepo: repo, logger: noopLogger },
      { cwd: CWD, maxAttempts: 3 },
      task.id
    );
    const out = await leaf.execute(baseCtx(task));
    expect(out.ok).toBe(true);
    expect(repo.calls).toBe(0);
  });

  it('commits dirty tree, records SHA on the running attempt, and persists', async () => {
    const repo = fakeRepo();
    const sha = 'a'.repeat(40);
    const task = makeInProgressTaskWithRunningAttempt();
    const message = task.name;
    const runner = scriptedRunner([
      { args: ['status', '--porcelain', '--untracked-files=normal'], result: ok(' M file\n') },
      { args: ['add', '-A'], result: ok() },
      { args: ['status', '--porcelain', '--untracked-files=normal'], result: ok('M  file\n') },
      { args: ['commit', '-m', message], result: ok() },
      { args: ['rev-parse', 'HEAD'], result: ok(`${sha}\n`) },
    ]);
    const leaf = commitTaskLeaf(
      { gitRunner: runner, taskRepo: repo, logger: noopLogger },
      { cwd: CWD, maxAttempts: 3 },
      task.id
    );
    const verified = { cwd: CWD, outcome: 'success', coveredAllGates: true } as const;
    const out = await leaf.execute({ ...baseCtx(task), priorPostVerifyOutcome: verified });
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.value.ctx.priorPostVerifyOutcome).toStrictEqual({ ...verified, verifiedHead: sha });
      expect(out.value.ctx.lastCommitSha).toBe(sha);
      expect(out.value.ctx.currentTask?.attempts.at(-1)?.commitSha).toBe(sha);
    }
    expect(repo.calls).toBe(1);
  });

  it('FAILS the chain when commit returns non-zero — uncommitted changes must not be silently swallowed', async () => {
    // Swallowing a git failure would settle the task `done` with nothing committed, and no retry can
    // repair it — so the chain halts and the operator inspects the diff.
    const eventBus = createInMemoryEventBus();
    const eventLog = captureLogEvents(eventBus);
    const logger = createEventBusLogger({ eventBus, clock: () => NOW });
    const repo = fakeRepo();
    const task = makeInProgressTaskWithRunningAttempt();
    const message = task.name;
    const runner = scriptedRunner([
      { args: ['status', '--porcelain', '--untracked-files=normal'], result: ok(' M file\n') },
      { args: ['add', '-A'], result: ok() },
      { args: ['status', '--porcelain', '--untracked-files=normal'], result: ok('M  file\n') },
      { args: ['commit', '-m', message], result: ok('fatal: unable to write new index file', 128) },
    ]);
    const leaf = commitTaskLeaf({ gitRunner: runner, taskRepo: repo, logger }, { cwd: CWD, maxAttempts: 3 }, task.id);
    const out = await leaf.execute(baseCtx(task));
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error.error.message).toMatch(/git commit failed/);
    }
    expect(eventLog.some((e) => e.level === 'error' && e.message.includes('halting chain'))).toBe(true);
    // The task was not persisted — settle won't run, the task stays in_progress.
    expect(repo.calls).toBe(0);
  });

  describe('a commit hook refuses the work', () => {
    const refused = (task: InProgressTask, output: string) =>
      scriptedRunner([
        { args: ['status', '--porcelain', '--untracked-files=normal'], result: ok(' M file\n') },
        { args: ['add', '-A'], result: ok() },
        { args: ['status', '--porcelain', '--untracked-files=normal'], result: ok('M  file\n') },
        { args: ['commit', '-m', task.name], result: ok(output, 1) },
        { args: ['diff', '--cached', '--quiet'], result: ok('', 1) },
      ]);
    const run = async (output: string, maxAttempts: number) => {
      const repo = fakeRepo();
      const task = makeInProgressTaskWithRunningAttempt();
      const deps = { gitRunner: refused(task, output), taskRepo: repo, logger: noopLogger };
      const out = await commitTaskLeaf(deps, { cwd: CWD, maxAttempts }, task.id).execute({
        ...baseCtx(task),
        lastShouldFailAttempt: true,
        priorPostVerifyOutcome: { cwd: CWD, outcome: 'success', coveredAllGates: true },
      });
      if (!out.ok) throw out.error.error;
      return { ctx: out.value.ctx, repo };
    };

    it('fails the attempt for a retry while budget remains, and records what the hook said', async () => {
      const { ctx, repo } = await run('lint:\n  no-unused-vars', 3);

      expect(ctx.lastShouldFailAttempt).toBe(true);
      expect(ctx.lastBlockReason).toBe('commit hook rejected the commit: lint: no-unused-vars');
      expect(ctx.currentTask?.attempts.at(-1)?.commitRejection).toStrictEqual({ output: 'lint:\n  no-unused-vars' });
      expect(ctx.lastCommitSha).toBeUndefined();
      expect(ctx.priorPostVerifyOutcome?.verifiedHead).toBeUndefined();
      expect(repo.calls).toBe(1);
    });

    it('takes back an earlier retry grant on the last attempt, so the task blocks on the hook output', async () => {
      const { ctx } = await run('lint failed', 1);

      expect(ctx.lastShouldFailAttempt).toBe(false);
      expect(ctx.lastBlockReason).toBe('commit hook rejected the commit: lint failed');
    });

    it('bounds a noisy hook: the reason keeps the end, the attempt both ends', async () => {
      const { ctx } = await run(`HEAD ${'x'.repeat(50_000)} TAIL`, 3);

      expect(ctx.lastBlockReason?.length).toBeLessThan(350);
      expect(ctx.lastBlockReason).toMatch(/TAIL$/);
      const stored = ctx.currentTask?.attempts.at(-1)?.commitRejection?.output ?? '';
      expect(stored.length).toBeLessThan(9_000);
      expect(stored).toMatch(/^HEAD[\s\S]*TAIL$/);
      expect(stored).not.toContain('verify log');
    });
  });

  it('runs the commit with a hook-length budget and the chain abort signal', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const seen: Array<GitRunOptions | undefined> = [];
    const runner: GitRunner = {
      async run(_, args, opts) {
        if (args[0] === 'commit') seen.push(opts);
        if (args[0] === 'status') return ok(' M file\n');
        if (args[0] === 'rev-parse') return ok(`${'f'.repeat(40)}\n`);
        return ok();
      },
    };
    const controller = new AbortController();
    const leaf = commitTaskLeaf(
      { gitRunner: runner, taskRepo: fakeRepo(), logger: noopLogger },
      { cwd: CWD, maxAttempts: 3 },
      task.id
    );

    await leaf.execute(baseCtx(task), controller.signal);

    expect(seen).toEqual([{ timeoutMs: GIT_HOOK_TIMEOUT_MS, signal: controller.signal }]);
  });

  it('uses proposedCommitMessage from ctx in preference to the task-name fallback', async () => {
    const repo = fakeRepo();
    const task = makeInProgressTaskWithRunningAttempt();
    const sha = 'd'.repeat(40);
    let observedMessage: string | undefined;
    const runner: GitRunner = {
      async run(_, args) {
        if (args[0] === 'commit') {
          observedMessage = args[2];
          return ok();
        }
        if (args[0] === 'add') return ok();
        if (args[0] === 'status') return ok(' M file\n');
        if (args[0] === 'rev-parse') return ok(`${sha}\n`);
        throw new Error('unhandled');
      },
    };
    const leaf = commitTaskLeaf(
      { gitRunner: runner, taskRepo: repo, logger: noopLogger },
      { cwd: CWD, maxAttempts: 3 },
      task.id
    );
    const ctx: ImplementCtx = {
      ...baseCtx(task),
      proposedCommitMessage: { subject: 'add user-id index', body: 'Speeds up the session lookup hot path.' },
    };
    await leaf.execute(ctx);
    expect(observedMessage).toBe('add user-id index\n\nSpeeds up the session lookup hot path.');
  });

  it('uses proposedCommitMessage subject-only when no body is supplied', async () => {
    const repo = fakeRepo();
    const task = makeInProgressTaskWithRunningAttempt();
    const sha = 'e'.repeat(40);
    let observedMessage: string | undefined;
    const runner: GitRunner = {
      async run(_, args) {
        if (args[0] === 'commit') {
          observedMessage = args[2];
          return ok();
        }
        if (args[0] === 'add') return ok();
        if (args[0] === 'status') return ok(' M file\n');
        if (args[0] === 'rev-parse') return ok(`${sha}\n`);
        throw new Error('unhandled');
      },
    };
    const leaf = commitTaskLeaf(
      { gitRunner: runner, taskRepo: repo, logger: noopLogger },
      { cwd: CWD, maxAttempts: 3 },
      task.id
    );
    const ctx: ImplementCtx = {
      ...baseCtx(task),
      proposedCommitMessage: { subject: 'one-line message' },
    };
    await leaf.execute(ctx);
    expect(observedMessage).toBe('one-line message');
  });

  it('passes long task-name + description through verbatim (audit-[03]: no caps)', async () => {
    // Realistic AI-driven commit: long subject + multi-paragraph WHY. Commit messages are
    // signal bodies — they land verbatim on git, no truncation, no ellipsis.
    const repo = fakeRepo();
    const baseTask = makeInProgressTaskWithRunningAttempt({});
    const task: Task = {
      ...baseTask,
      name: 'Add "exphub" confetti easter egg',
      description:
        "Wire a global keyboard listener that fires a canvas-confetti burst when the user types 'exphub' anywhere on the page (excluding focused inputs/textareas), respecting prefers-reduced-motion. Reuses the existing useSecretWord hook by generalizing its hardcoded trigger words into a parameter so both the new ConfettiEasterEgg and the existing MaintainerEasterEgg share one hook.",
    };
    const sha = 'a'.repeat(40);
    let observedMessage: string | undefined;
    const runner: GitRunner = {
      async run(_, args) {
        if (args[0] === 'commit') {
          observedMessage = args[2];
          return ok();
        }
        if (args[0] === 'add') return ok();
        if (args[0] === 'status') return ok(' M file\n');
        if (args[0] === 'rev-parse') return ok(`${sha}\n`);
        throw new Error('unhandled');
      },
    };
    const leaf = commitTaskLeaf(
      { gitRunner: runner, taskRepo: repo, logger: noopLogger },
      { cwd: CWD, maxAttempts: 3 },
      task.id
    );
    const out = await leaf.execute(baseCtx(task));
    expect(out.ok).toBe(true);
    expect(observedMessage).toBeDefined();
    expect(observedMessage!.startsWith('Add "exphub" confetti easter egg\n\n')).toBe(true);
    expect(observedMessage!).toContain(task.description!);
    expect(observedMessage!.endsWith('...')).toBe(false);
  });

  it('passes a long proposed AI commit message through verbatim', async () => {
    const repo = fakeRepo();
    const task = makeInProgressTaskWithRunningAttempt();
    const sha = 'b'.repeat(40);
    let observedMessage: string | undefined;
    const runner: GitRunner = {
      async run(_, args) {
        if (args[0] === 'commit') {
          observedMessage = args[2];
          return ok();
        }
        if (args[0] === 'add') return ok();
        if (args[0] === 'status') return ok(' M file\n');
        if (args[0] === 'rev-parse') return ok(`${sha}\n`);
        throw new Error('unhandled');
      },
    };
    const leaf = commitTaskLeaf(
      { gitRunner: runner, taskRepo: repo, logger: noopLogger },
      { cwd: CWD, maxAttempts: 3 },
      task.id
    );
    const longBody = 'x'.repeat(2000);
    const ctx: ImplementCtx = {
      ...baseCtx(task),
      proposedCommitMessage: {
        subject: 'feat(easter-egg): add exphub confetti',
        body: longBody,
      },
    };
    await leaf.execute(ctx);
    expect(observedMessage).toBeDefined();
    expect(observedMessage!).toBe(`feat(easter-egg): add exphub confetti\n\n${longBody}`);
    expect(observedMessage!.endsWith('...')).toBe(false);
  });

  it('appends a ` (<ref>)` suffix to the subject line when the task carries externalRefs', async () => {
    const repo = fakeRepo();
    const baseTask = makeInProgressTaskWithRunningAttempt();
    const task: Task = { ...baseTask, externalRefs: ['#123'] };
    const sha = '1'.repeat(40);
    let observedMessage: string | undefined;
    const runner: GitRunner = {
      async run(_, args) {
        if (args[0] === 'commit') {
          observedMessage = args[2];
          return ok();
        }
        if (args[0] === 'add') return ok();
        if (args[0] === 'status') return ok(' M file\n');
        if (args[0] === 'rev-parse') return ok(`${sha}\n`);
        throw new Error('unhandled');
      },
    };
    const leaf = commitTaskLeaf(
      { gitRunner: runner, taskRepo: repo, logger: noopLogger },
      { cwd: CWD, maxAttempts: 3 },
      task.id
    );
    const ctx: ImplementCtx = {
      ...baseCtx(task),
      proposedCommitMessage: { subject: 'feat(auth): rotate refresh tokens', body: 'WHY this matters' },
    };
    await leaf.execute(ctx);
    expect(observedMessage).toBeDefined();
    // Suffix on the subject line, body unchanged.
    expect(observedMessage!).toBe('feat(auth): rotate refresh tokens (#123)\n\nWHY this matters');
    // No body trailer — auto-close lives in the PR body.
    expect(observedMessage!).not.toContain('Closes');
  });

  it('renders multiple refs comma-separated inside one paren for multi-ref tasks', async () => {
    const repo = fakeRepo();
    const baseTask = makeInProgressTaskWithRunningAttempt();
    const task: Task = { ...baseTask, externalRefs: ['#123', '!456'] };
    const sha = '2'.repeat(40);
    let observedMessage: string | undefined;
    const runner: GitRunner = {
      async run(_, args) {
        if (args[0] === 'commit') {
          observedMessage = args[2];
          return ok();
        }
        if (args[0] === 'add') return ok();
        if (args[0] === 'status') return ok(' M file\n');
        if (args[0] === 'rev-parse') return ok(`${sha}\n`);
        throw new Error('unhandled');
      },
    };
    const leaf = commitTaskLeaf(
      { gitRunner: runner, taskRepo: repo, logger: noopLogger },
      { cwd: CWD, maxAttempts: 3 },
      task.id
    );
    // No proposed message → default factory + suffix append.
    await leaf.execute(baseCtx(task));
    expect(observedMessage).toBeDefined();
    // The subject from the default factory + the refs suffix lands on a single line.
    const firstLine = observedMessage!.split('\n')[0] ?? '';
    expect(firstLine.endsWith(' (#123, !456)')).toBe(true);
  });

  it('does not append a suffix when the task has no externalRefs', async () => {
    const repo = fakeRepo();
    const task = makeInProgressTaskWithRunningAttempt();
    const sha = '3'.repeat(40);
    let observedMessage: string | undefined;
    const runner: GitRunner = {
      async run(_, args) {
        if (args[0] === 'commit') {
          observedMessage = args[2];
          return ok();
        }
        if (args[0] === 'add') return ok();
        if (args[0] === 'status') return ok(' M file\n');
        if (args[0] === 'rev-parse') return ok(`${sha}\n`);
        throw new Error('unhandled');
      },
    };
    const leaf = commitTaskLeaf(
      { gitRunner: runner, taskRepo: repo, logger: noopLogger },
      { cwd: CWD, maxAttempts: 3 },
      task.id
    );
    const ctx: ImplementCtx = {
      ...baseCtx(task),
      proposedCommitMessage: { subject: 'chore: nothing fancy', body: 'no suffix please' },
    };
    await leaf.execute(ctx);
    expect(observedMessage).toBeDefined();
    expect(observedMessage).not.toContain('Closes');
    expect(observedMessage).toBe('chore: nothing fancy\n\nno suffix please');
  });

  it('appends suffix verbatim alongside a long body — no truncation, body untouched', async () => {
    // Realistic shape: a long AI-written body plus the harness-appended subject suffix.
    // Audit-[03]: nothing gets clipped at write time. The body lands intact; only the
    // subject grows by the parenthesized refs.
    const repo = fakeRepo();
    const baseTask = makeInProgressTaskWithRunningAttempt();
    const task: Task = { ...baseTask, externalRefs: ['#9999'] };
    const sha = '4'.repeat(40);
    let observedMessage: string | undefined;
    const runner: GitRunner = {
      async run(_, args) {
        if (args[0] === 'commit') {
          observedMessage = args[2];
          return ok();
        }
        if (args[0] === 'add') return ok();
        if (args[0] === 'status') return ok(' M file\n');
        if (args[0] === 'rev-parse') return ok(`${sha}\n`);
        throw new Error('unhandled');
      },
    };
    const leaf = commitTaskLeaf(
      { gitRunner: runner, taskRepo: repo, logger: noopLogger },
      { cwd: CWD, maxAttempts: 3 },
      task.id
    );
    const subject = 'feat(auth): switch session lookup to user-id index';
    const body = 'x'.repeat(2000);
    const ctx: ImplementCtx = {
      ...baseCtx(task),
      proposedCommitMessage: { subject, body },
    };
    await leaf.execute(ctx);
    expect(observedMessage).toBeDefined();
    expect(observedMessage!).toBe(`${subject} (#9999)\n\n${body}`);
    expect(observedMessage!.endsWith('...')).toBe(false);
  });

  it('threads the subject suffix only — body trailer never appears', async () => {
    // The AI's parse-time `commit-message` signal cannot carry the deterministic refs
    // (the AI never sees the task's externalRefs). The commit-task leaf appends them as
    // a subject suffix; PR-body-level `Closes #X` is the create-pr flow's job, so no body
    // trailer is added here.
    const repo = fakeRepo();
    const baseTask = makeInProgressTaskWithRunningAttempt();
    const task: Task = { ...baseTask, externalRefs: ['#128'] };
    const sha = '5'.repeat(40);
    let observedMessage: string | undefined;
    const runner: GitRunner = {
      async run(_, args) {
        if (args[0] === 'commit') {
          // `git commit -m <message>` — capture the resolved message argv passed to git.
          const mIdx = args.indexOf('-m');
          if (mIdx !== -1 && args[mIdx + 1] !== undefined) {
            observedMessage = args[mIdx + 1];
          }
          return ok();
        }
        if (args[0] === 'add') return ok();
        if (args[0] === 'status') return ok(' M file\n');
        if (args[0] === 'rev-parse') return ok(`${sha}\n`);
        throw new Error('unhandled');
      },
    };
    const leaf = commitTaskLeaf(
      { gitRunner: runner, taskRepo: repo, logger: noopLogger },
      { cwd: CWD, maxAttempts: 3 },
      task.id
    );
    const ctx: ImplementCtx = {
      ...baseCtx(task),
      proposedCommitMessage: { subject: 'feat(tui): show full commit message', body: 'Why this matters.' },
    };
    await leaf.execute(ctx);
    expect(observedMessage).toBeDefined();
    // Subject ends with the ref, body untouched, no `Closes` line anywhere.
    expect(observedMessage).toBe('feat(tui): show full commit message (#128)\n\nWhy this matters.');
    expect(observedMessage).not.toContain('Closes');
  });

  it('is idempotent: a subject already ending in the verbatim suffix is left untouched', async () => {
    const repo = fakeRepo();
    const baseTask = makeInProgressTaskWithRunningAttempt();
    const task: Task = { ...baseTask, externalRefs: ['#7'] };
    const sha = '6'.repeat(40);
    let observedMessage: string | undefined;
    const runner: GitRunner = {
      async run(_, args) {
        if (args[0] === 'commit') {
          observedMessage = args[2];
          return ok();
        }
        if (args[0] === 'add') return ok();
        if (args[0] === 'status') return ok(' M file\n');
        if (args[0] === 'rev-parse') return ok(`${sha}\n`);
        throw new Error('unhandled');
      },
    };
    const leaf = commitTaskLeaf(
      { gitRunner: runner, taskRepo: repo, logger: noopLogger },
      { cwd: CWD, maxAttempts: 3 },
      task.id
    );
    const ctx: ImplementCtx = {
      ...baseCtx(task),
      // Generator hand-authored the ref already — leaf must not double up.
      proposedCommitMessage: { subject: 'fix(ui): rename button (#7)', body: 'Body line.' },
    };
    await leaf.execute(ctx);
    expect(observedMessage).toBe('fix(ui): rename button (#7)\n\nBody line.');
    expect(observedMessage).not.toMatch(/\(#7\) \(#7\)/);
  });
});
