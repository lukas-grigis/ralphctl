import { describe, expect, it, vi } from 'vitest';

import { Result } from '@src/domain/result.ts';
import { AbortError } from '@src/domain/value/error/abort-error.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { Task } from '@src/domain/entity/task.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import type { AppEvent } from '@src/business/observability/events.ts';
import type { EventBus } from '@src/business/observability/event-bus.ts';
import type { FileLocker } from '@src/integration/io/file-locker.ts';
import type { GitRunner } from '@src/integration/io/git-runner.ts';
import type { Element, ElementResult } from '@src/application/chain/element.ts';
import type { WaveBranch } from '@src/application/chain/run/wave-scheduler.ts';
import { sequential } from '@src/application/chain/build/sequential.ts';
import { leaf } from '@src/application/chain/build/leaf.ts';
import { createRunner, type Runner } from '@src/application/chain/run/runner.ts';
import { bridgeRunnerToEventBus } from '@src/application/observability/chain-runner-bridge.ts';
import type { ImplementCtx } from '@src/application/flows/implement/ctx.ts';
import type { ImplementDeps } from '@src/application/flows/implement/deps.ts';
import type { ImplementWavePlan } from '@src/application/flows/implement/flow.ts';
import {
  createParallelImplementElement,
  type ParallelImplementConfig,
} from '@src/application/flows/implement/parallel-element.ts';
import { implementBranchId } from '@src/application/flows/implement/merge-wave.ts';
import {
  buildWorktreeBranch,
  createFoldQueue,
  worktreePathFor,
  type BuildWaveBranchesDeps,
} from '@src/application/flows/implement/wave-branch.ts';
import type { RepoExecConfig } from '@src/application/flows/implement/leaves/resolve-repo.ts';
import { failCurrentAttempt } from '@src/domain/entity/task-settle.ts';
import { startNextAttempt } from '@src/domain/entity/task-attempts.ts';
import { startAttemptLeaf } from '@src/application/flows/implement/leaves/start-attempt.ts';
import { settleAttemptLeaf } from '@src/application/flows/implement/leaves/settle-attempt.ts';
import { adoptPersistedBlocksLeaf } from '@src/application/flows/implement/leaves/adopt-persisted-blocks.ts';
import { dependencyGateLeaf } from '@src/application/flows/implement/leaves/dependency-gate.ts';
import { quarantineStashMessage } from '@src/domain/value/quarantine-stash-message.ts';
import { saveTasksLeaf } from '@src/application/flows/_shared/task/save.ts';

import {
  absolutePath,
  FIXED_LATER,
  makeDoneTask,
  makeInProgressTaskWithRunningAttempt,
  makePlannedSprint,
  makeTodoTask,
} from '@tests/fixtures/domain.ts';
import { noopLogger } from '@tests/fixtures/noop-logger.ts';
import {
  abortLandsIn,
  fakeGitRecordingCwd,
  recordingTaskRepo,
  type RecordingTaskRepo,
  turnEndedBlocked,
} from '@tests/fixtures/implement-parallel.ts';

const SPRINT_DIR = absolutePath('/data/sprints/s1');
const LOCKS_ROOT = absolutePath('/state/locks');

const stubBus = (events: AppEvent[]): EventBus => ({
  publish: (e) => events.push(e),
  subscribe: () => () => {},
});

/** A real-ish file locker that records lock/unlock order and holds the lock across `fn`. */
const recordingLocker = (log: string[]): FileLocker => ({
  async withLock(_lockPath, fn) {
    log.push('lock-acquire');
    try {
      const value = await fn(new AbortController().signal);
      return Result.ok(value) as never;
    } finally {
      log.push('lock-release');
    }
  },
});

/** A file locker that always fails to acquire (contention). */
const failingLocker = (): FileLocker => ({
  async withLock() {
    return Result.error(new StorageError({ subCode: 'lock', message: 'contended' }));
  },
});

/** A trivial element that tags ctx and records its run in `log`. */
const tagElement = (name: string, log: string[], tag?: (ctx: ImplementCtx) => ImplementCtx): Element<ImplementCtx> => ({
  name,
  async execute(ctx): Promise<ElementResult<ImplementCtx>> {
    log.push(name);
    return Result.ok({ ctx: tag ? tag(ctx) : ctx, trace: [] });
  },
});

/** Mutable cell recording the task list the epilogue stand-in was handed (mimics `saveTasksLeaf`). */
interface Persisted {
  tasks: readonly Task[] | undefined;
}

/** An epilogue stand-in that records the `tasks` it was handed (mimics `saveTasksLeaf`). */
const recordingEpilogue = (log: string[], persisted: Persisted): Element<ImplementCtx> => ({
  name: 'implement-epilogue',
  async execute(ctx): Promise<ElementResult<ImplementCtx>> {
    log.push('epilogue');
    persisted.tasks = ctx.tasks;
    return Result.ok({ ctx, trace: [] });
  },
});

/**
 * A branch element that completes immediately, settling its task `done`. Mirrors the real branch
 * contract: the outcome ctx carries ONLY the branch's OWN task (so the merge overlay is disjoint).
 */
const doneBranch = (task: Task, log: string[]): WaveBranch<ImplementCtx> => ({
  id: `task-${String(task.id)}`,
  element: {
    name: `branch-${String(task.id)}`,
    async execute(ctx): Promise<ElementResult<ImplementCtx>> {
      log.push(`branch-${task.name}`);
      const done: Task = { ...makeDoneTask({ name: task.name }), id: task.id };
      return Result.ok({ ctx: { ...ctx, tasks: [done] }, trace: [] });
    },
  },
});

/** A branch element that hangs until aborted (mimics a long task killed mid-flight). */
const hangingBranch = (task: Task, log: string[], cleanups: string[]): WaveBranch<ImplementCtx> => ({
  id: `task-${String(task.id)}`,
  element: {
    name: `branch-${String(task.id)}`,
    async execute(_ctx, signal): Promise<ElementResult<ImplementCtx>> {
      log.push(`branch-${task.name}`);
      await new Promise<void>((resolve) => {
        if (signal?.aborted) return resolve();
        signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      cleanups.push(task.name); // a stand-in for worktree cleanup
      const error = new AbortError({ elementName: `branch-${String(task.id)}` });
      return Result.error({
        error,
        trace: [{ elementName: `branch-${String(task.id)}`, status: 'aborted', durationMs: 0, error }],
      });
    },
  },
});

const plan = (
  prologue: Element<ImplementCtx>,
  epilogue: Element<ImplementCtx>,
  waves: ReadonlyArray<readonly Task[]>
): ImplementWavePlan => ({ prologue, epilogue, waves, lockKey: SPRINT_DIR });

const baseConfig = (
  over: Partial<ParallelImplementConfig> & { buildWaves: ParallelImplementConfig['buildWaves'] },
  locker: FileLocker,
  bus: EventBus
): ParallelImplementConfig => ({
  fileLocker: locker,
  locksRoot: LOCKS_ROOT,
  eventBus: bus,
  maxConcurrency: 3,
  sessionId: (() => {
    let n = 0;
    return () => `sub-${String(n++)}`;
  })(),
  ...over,
});

const ctxWith = (tasks: readonly Task[]): ImplementCtx => {
  const sprint = makePlannedSprint();
  return { sprintId: sprint.id, sprint, tasks };
};

describe('createParallelImplementElement — happy path under one held lock', () => {
  it('runs prologue → waves → epilogue inside ONE held lock, in that order', async () => {
    const t1 = makeTodoTask({ name: 't1' });
    const t2 = makeTodoTask({ name: 't2' });
    const log: string[] = [];
    const persisted: Persisted = { tasks: undefined };
    const lockLog: string[] = [];
    const locker = recordingLocker(lockLog);
    const bus = stubBus([]);

    const prologue = tagElement('implement-prologue', log);
    const epilogue = recordingEpilogue(log, persisted);
    const branches = [[doneBranch(t1, log), doneBranch(t2, log)]];

    const element = createParallelImplementElement(
      plan(prologue, epilogue, [[t1, t2]]),
      baseConfig({ buildWaves: () => branches }, locker, bus)
    );
    const result = await element.execute(ctxWith([t1, t2]));

    expect(result.ok).toBe(true);
    // Prologue before any branch; epilogue after both branches; all between lock acquire + release.
    expect(log[0]).toBe('implement-prologue');
    expect(log[log.length - 1]).toBe('epilogue');
    expect(lockLog).toEqual(['lock-acquire', 'lock-release']);
    // Epilogue persisted both tasks done.
    expect(persisted.tasks?.every((t) => t.status === 'done')).toBe(true);
  });
});

describe('createParallelImplementElement — a branch that fails', () => {
  const failBranch = (task: Task, message: string): WaveBranch<ImplementCtx> => ({
    id: implementBranchId(task.id),
    element: leaf<ImplementCtx, void, void>(`branch-${task.name}`, {
      useCase: { execute: async () => Result.error(new StorageError({ subCode: 'io', message })) },
      input: () => undefined,
      output: (ctx) => ctx,
    }),
  });

  it('ends the run failed, naming the task, after the later waves and the epilogue ran', async () => {
    const bad = makeTodoTask({ name: 'bad' });
    const good = makeTodoTask({ name: 'good' });
    const later = makeTodoTask({ name: 'later' });
    const log: string[] = [];
    const persisted: Persisted = { tasks: undefined };

    const element = createParallelImplementElement(
      plan(tagElement('implement-prologue', log), recordingEpilogue(log, persisted), [[bad, good], [later]]),
      baseConfig(
        { buildWaves: () => [[failBranch(bad, 'disk full.\nstack'), doneBranch(good, log)], [doneBranch(later, log)]] },
        recordingLocker([]),
        stubBus([])
      )
    );
    const result = await element.execute(ctxWith([bad, good, later]));

    if (result.ok) throw new Error('expected the run to end failed');
    expect(result.error.error.message).toBe('Task "bad" failed: disk full');
    expect(log.at(-1)).toBe('epilogue');
    expect(persisted.tasks?.map((t) => t.status)).toStrictEqual(['todo', 'done', 'done']);
  });
});

describe('createParallelImplementElement — step starts', () => {
  it('forwards prologue and epilogue leaf starts to the host before their steps', async () => {
    const t1 = makeTodoTask({ name: 't1' });
    const log: string[] = [];
    const okLeaf = (name: string): Element<ImplementCtx> =>
      leaf<ImplementCtx, void, void>(name, {
        useCase: { execute: async () => Result.ok(undefined) },
        input: () => undefined,
        output: (ctx) => ctx,
      });
    const element = createParallelImplementElement(
      plan(okLeaf('load'), okLeaf('save'), [[t1]]),
      baseConfig({ buildWaves: () => [[doneBranch(t1, log)]] }, recordingLocker([]), stubBus([]))
    );
    const events: string[] = [];

    const result = await element.execute(
      ctxWith([t1]),
      undefined,
      (e) => events.push(`${e.status}:${e.elementName}`),
      (s) => events.push(`start:${s.elementName}`)
    );

    expect(result.ok).toBe(true);
    expect(events).toEqual(['start:load', 'completed:load', 'start:save', 'completed:save']);
  });

  it('forwards every branch step and start to the host, so the host trace carries each task', async () => {
    const t1 = makeTodoTask({ name: 't1' });
    const t2 = makeTodoTask({ name: 't2' });
    const okLeaf = (name: string): Element<ImplementCtx> =>
      leaf<ImplementCtx, void, void>(name, {
        useCase: { execute: async () => Result.ok(undefined) },
        input: () => undefined,
        output: (ctx) => ctx,
      });
    const leafBranch = (task: Task): WaveBranch<ImplementCtx> => ({
      id: `task-${String(task.id)}`,
      element: sequential<ImplementCtx>(`branch-${task.name}`, [okLeaf(`work-${task.name}`)]),
    });
    const element = createParallelImplementElement(
      plan(okLeaf('load'), okLeaf('save'), [[t1, t2]]),
      baseConfig({ buildWaves: () => [[leafBranch(t1), leafBranch(t2)]] }, recordingLocker([]), stubBus([]))
    );
    const events: string[] = [];

    const result = await element.execute(
      ctxWith([t1, t2]),
      undefined,
      (e) => events.push(`${e.status}:${e.elementName}`),
      (s) => events.push(`start:${s.elementName}`)
    );

    expect(result.ok).toBe(true);
    for (const name of ['work-t1', 'work-t2']) {
      expect(events).toContain(`start:${name}`);
      expect(events.indexOf(`start:${name}`)).toBeLessThan(events.indexOf(`completed:${name}`));
    }
    expect(events.indexOf('completed:load')).toBeLessThan(events.indexOf('start:work-t1'));
    expect(events.indexOf('completed:work-t2')).toBeLessThan(events.indexOf('start:save'));
  });
});

describe('createParallelImplementElement — event bus', () => {
  it('publishes each branch step once, under the branch chain, though the host runner is bridged too', async () => {
    const t1 = makeTodoTask({ name: 't1' });
    const okLeaf = (name: string): Element<ImplementCtx> =>
      leaf<ImplementCtx, void, void>(name, {
        useCase: { execute: async () => Result.ok(undefined) },
        input: () => undefined,
        output: (ctx) => ctx,
      });
    const branchId = `task-${String(t1.id)}`;
    const events: AppEvent[] = [];
    const bus = stubBus(events);
    const element = createParallelImplementElement(
      plan(okLeaf('load'), okLeaf('save'), [[t1]]),
      baseConfig(
        {
          buildWaves: () => [[{ id: branchId, element: sequential<ImplementCtx>('branch', [okLeaf('work')]) }]],
        },
        recordingLocker([]),
        bus
      )
    );
    const host = createRunner<ImplementCtx>({ id: 'host', element, initialCtx: ctxWith([t1]) });
    bridgeRunnerToEventBus(host as Runner<unknown>, bus, { flowId: 'implement' });

    await host.start();

    const stepEvents = (name: string): string[] =>
      events.flatMap((e) =>
        (e.type === 'chain-step-started' || e.type === 'chain-step-completed') && e.elementName === name
          ? [`${e.type}@${e.chainId}`]
          : []
      );
    expect(stepEvents('work')).toEqual([`chain-step-started@${branchId}`, `chain-step-completed@${branchId}`]);
    // The host trace still carries the branch step for the step display.
    expect(host.trace.map((e) => e.elementName)).toContain('work');
    // A branch is a nested run: its start names the host, so it never reads as a run of its own.
    const started = events.filter((e) => e.type === 'chain-started');
    expect(started.find((e) => e.chainId === branchId)).toMatchObject({ parentChainId: 'host' });
    expect(started.find((e) => e.chainId === 'host')).not.toHaveProperty('parentChainId');
  });
});

describe('createParallelImplementElement — plan tree', () => {
  it('exposes prologue, a display-only implement-waves node over every branch, and epilogue', async () => {
    const t1 = makeTodoTask({ name: 't1' });
    const t2 = makeTodoTask({ name: 't2' });
    const log: string[] = [];
    const branches = [[doneBranch(t1, log)], [doneBranch(t2, log)]];
    const buildWaves = vi.fn(() => branches);
    const element = createParallelImplementElement(
      plan(tagElement('implement-prologue', log), tagElement('implement-epilogue', log), [[t1], [t2]]),
      baseConfig({ buildWaves }, recordingLocker([]), stubBus([]))
    );

    expect(element.children?.map((c) => c.name)).toEqual([
      'implement-prologue',
      'implement-waves',
      'implement-epilogue',
    ]);
    const waves = element.children?.[1];
    expect(waves?.label).toBe('Run tasks');
    expect(waves?.children?.map((c) => c.name)).toEqual([`branch-${String(t1.id)}`, `branch-${String(t2.id)}`]);
    expect((await waves!.execute(ctxWith([t1, t2]))).ok).toBe(false);

    // The display walk and the run share one build of the branches.
    expect((await element.execute(ctxWith([t1, t2]))).ok).toBe(true);
    expect(buildWaves).toHaveBeenCalledTimes(1);
  });
});

describe('createParallelImplementElement — B4 abort durability gate', () => {
  it('persists task-1 (folded) as done on abort during task-2; tasks 2/3 stay todo; AbortError verbatim', async () => {
    const t1 = makeTodoTask({ name: 't1' });
    const t2 = makeTodoTask({ name: 't2' });
    const t3 = makeTodoTask({ name: 't3' });
    const log: string[] = [];
    const cleanups: string[] = [];
    const persisted: Persisted = { tasks: undefined };
    const lockLog: string[] = [];
    const locker = recordingLocker(lockLog);
    const bus = stubBus([]);
    const ac = new AbortController();

    // Wave of 3: t1 folds done immediately; t2 + t3 hang. Abort fires after t1 completes.
    const branches = [
      [completeThenAbort(t1, log, ac), hangingBranch(t2, log, cleanups), hangingBranch(t3, log, cleanups)],
    ];

    const prologue = tagElement('implement-prologue', log);
    const epilogue = recordingEpilogue(log, persisted);

    const element = createParallelImplementElement(
      plan(prologue, epilogue, [[t1, t2, t3]]),
      baseConfig({ buildWaves: () => branches, maxConcurrency: 3 }, locker, bus)
    );
    const result = await element.execute(ctxWith([t1, t2, t3]), ac.signal);

    // AbortError propagates verbatim so the sprint stays runnable.
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.error).toBeInstanceOf(AbortError);

    // THE B4 GATE: the epilogue STILL ran (under the lock) on the partially-merged ctx, so task-1's
    // fold is durably recorded as done; tasks 2 + 3 reset to todo (never folded) and re-run.
    expect(log).toContain('epilogue');
    expect(persisted.tasks?.find((t) => t.id === t1.id)?.status).toBe('done');
    expect(persisted.tasks?.find((t) => t.id === t2.id)?.status).toBe('todo');
    expect(persisted.tasks?.find((t) => t.id === t3.id)?.status).toBe('todo');
    // The hanging branches ran their cleanup (worktree teardown stand-in).
    expect(cleanups.sort()).toEqual(['t2', 't3']);
    // Everything stayed inside the single held lock.
    expect(lockLog).toEqual(['lock-acquire', 'lock-release']);
  });
});

describe('createParallelImplementElement — operator abort from INSIDE a branch', () => {
  it('stops the schedule (no later wave), keeps the durable fold, and returns the operator AbortError verbatim', async () => {
    // The operator answers "abort" at an in-branch prompt (e.g. the red-baseline gate in
    // verify-execution): the branch chain returns an AbortError with the OUTER signal untouched.
    // The whole run must stop — not carry on spending AI sessions on the remaining waves.
    const t1 = makeTodoTask({ name: 't1' });
    const t2 = makeTodoTask({ name: 't2' });
    const t3 = makeTodoTask({ name: 't3' });
    const log: string[] = [];
    const persisted: Persisted = { tasks: undefined };
    const lockLog: string[] = [];
    const bus = stubBus([]);
    const operatorAbort = new AbortError({
      elementName: 'verify-execution',
      reason: 'operator aborted sprint on broken baseline',
    });

    const abortingBranch: WaveBranch<ImplementCtx> = {
      id: `task-${String(t2.id)}`,
      element: {
        name: `branch-${String(t2.id)}`,
        async execute(): Promise<ElementResult<ImplementCtx>> {
          log.push(`branch-${t2.name}`);
          return Result.error({
            error: operatorAbort,
            trace: [{ elementName: 'verify-execution', status: 'aborted', durationMs: 0, error: operatorAbort }],
          });
        },
      },
    };

    const branches = [[doneBranch(t1, log), abortingBranch], [doneBranch(t3, log)]];
    const element = createParallelImplementElement(
      plan(tagElement('implement-prologue', log), recordingEpilogue(log, persisted), [[t1, t2], [t3]]),
      baseConfig({ buildWaves: () => branches }, recordingLocker(lockLog), bus)
    );

    const result = await element.execute(ctxWith([t1, t2, t3]));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    // The operator's own AbortError, verbatim — reason string intact.
    expect(result.error.error).toBe(operatorAbort);
    // Wave 1 never launched.
    expect(log).not.toContain(`branch-${t3.name}`);
    // The epilogue still ran under the lock and recorded the fold that DID happen.
    expect(log).toContain('epilogue');
    expect(persisted.tasks?.find((t) => t.id === t1.id)?.status).toBe('done');
    expect(persisted.tasks?.find((t) => t.id === t3.id)?.status).toBe('todo');
    expect(lockLog).toEqual(['lock-acquire', 'lock-release']);
  });
});

/** A branch that settles task `done`, then trips the abort controller so siblings get killed. */
const completeThenAbort = (task: Task, log: string[], ac: AbortController): WaveBranch<ImplementCtx> => ({
  id: `task-${String(task.id)}`,
  element: {
    name: `branch-${String(task.id)}`,
    async execute(ctx): Promise<ElementResult<ImplementCtx>> {
      log.push(`branch-${task.name}`);
      const done: Task = { ...makeDoneTask({ name: task.name }), id: task.id };
      // Fire the abort on the next microtask so this branch completes first, THEN siblings are killed.
      queueMicrotask(() => ac.abort());
      return Result.ok({ ctx: { ...ctx, tasks: [done] }, trace: [] });
    },
  },
});

describe('createParallelImplementElement — prologue failure', () => {
  it('propagates the prologue error without running waves or the epilogue, and still releases the lock', async () => {
    const t1 = makeTodoTask({ name: 't1' });
    const log: string[] = [];
    const persisted: Persisted = { tasks: undefined };
    const lockLog: string[] = [];
    const bus = stubBus([]);

    const failingPrologue: Element<ImplementCtx> = {
      name: 'implement-prologue',
      async execute(): Promise<ElementResult<ImplementCtx>> {
        log.push('implement-prologue');
        const error = new StorageError({ subCode: 'io', message: 'dirty tree' });
        return Result.error({
          error,
          trace: [{ elementName: 'implement-prologue', status: 'failed', durationMs: 0, error }],
        });
      },
    };
    const epilogue = recordingEpilogue(log, persisted);
    const buildWaves = vi.fn(() => [] as ReadonlyArray<ReadonlyArray<WaveBranch<ImplementCtx>>>);

    const element = createParallelImplementElement(
      plan(failingPrologue, epilogue, [[t1]]),
      baseConfig({ buildWaves }, recordingLocker(lockLog), bus)
    );
    const result = await element.execute(ctxWith([t1]));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.error).toBeInstanceOf(StorageError);
    // No waves, no epilogue — a stray save-tasks would fail on the launcher's tasks-less ctx.
    expect(buildWaves).not.toHaveBeenCalled();
    expect(log).toEqual(['implement-prologue']);
    expect(persisted.tasks).toBeUndefined();
    expect(lockLog).toEqual(['lock-acquire', 'lock-release']);
  });
});

describe('createParallelImplementElement — lock contention', () => {
  it('surfaces the lock failure without running prologue / waves / epilogue', async () => {
    const t1 = makeTodoTask({ name: 't1' });
    const log: string[] = [];
    const buildWaves = vi.fn(() => [] as ReadonlyArray<ReadonlyArray<WaveBranch<ImplementCtx>>>);

    const element = createParallelImplementElement(
      plan(tagElement('implement-prologue', log), tagElement('implement-epilogue', log), [[t1]]),
      baseConfig({ buildWaves }, failingLocker(), stubBus([]))
    );
    const result = await element.execute(ctxWith([t1]));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.error).toBeInstanceOf(StorageError);
    expect(log).toEqual([]);
    expect(buildWaves).not.toHaveBeenCalled();
  });

  it('raises the same warn banner the serial path raises on contention', async () => {
    const t1 = makeTodoTask({ name: 't1' });
    const events: AppEvent[] = [];
    const element = createParallelImplementElement(
      plan(tagElement('implement-prologue', []), tagElement('implement-epilogue', []), [[t1]]),
      baseConfig({ buildWaves: () => [] }, failingLocker(), stubBus(events))
    );

    await element.execute(ctxWith([t1]));

    expect(events).toContainEqual(expect.objectContaining({ type: 'banner-show', tier: 'warn', message: 'contended' }));
  });
});

describe('createParallelImplementElement — uses the sprint-dir lock key', () => {
  it('locks on repoLockFile(locksRoot, sprintDir) — same key the serial path uses', async () => {
    const t1 = makeTodoTask({ name: 't1' });
    let lockedPath: AbsolutePath | undefined;
    const locker: FileLocker = {
      async withLock(lockPath, fn) {
        lockedPath = lockPath;
        return Result.ok(await fn(new AbortController().signal)) as never;
      },
    };
    const element = createParallelImplementElement(
      plan(tagElement('implement-prologue', []), recordingEpilogue([], { tasks: undefined }), [[t1]]),
      baseConfig({ buildWaves: () => [[doneBranch(t1, [])]] }, locker, stubBus([]))
    );
    await element.execute(ctxWith([t1]));

    // The lock path is derived from the sprint-dir lock key (a `repo-<hash>.lock` under locksRoot).
    expect(lockedPath).toBeDefined();
    expect(String(lockedPath)).toContain(String(LOCKS_ROOT));
    expect(String(lockedPath)).toMatch(/repo-[0-9a-f]{16}\.lock$/);
  });
});

describe('createParallelImplementElement — lock contention (subCode)', () => {
  it('returns StorageError with subCode lock and never calls buildWaves when lock is contended', async () => {
    const t1 = makeTodoTask({ name: 't1' });
    const buildWaves = vi.fn(() => [] as ReadonlyArray<ReadonlyArray<WaveBranch<ImplementCtx>>>);
    const log: string[] = [];

    const element = createParallelImplementElement(
      plan(tagElement('implement-prologue', log), tagElement('implement-epilogue', log), [[t1]]),
      baseConfig({ buildWaves }, failingLocker(), stubBus([]))
    );
    const result = await element.execute(ctxWith([t1]));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.error).toBeInstanceOf(StorageError);
    expect((result.error.error as StorageError).subCode).toBe('lock');
    // No prologue/epilogue ran and no branch was built.
    expect(log).toEqual([]);
    expect(buildWaves).not.toHaveBeenCalled();
  });
});

describe('createParallelImplementElement — no EventBus subscriber leak after wave settles', () => {
  it('returns live-listener count to baseline (0 net) after execute resolves', async () => {
    const t1 = makeTodoTask({ name: 't1' });
    const log: string[] = [];
    const persisted: Persisted = { tasks: undefined };
    const lockLog: string[] = [];
    const locker = recordingLocker(lockLog);

    // Counting EventBus: subscribe increments the live counter; the returned unsubscribe
    // decrements it. After execute() the counter must be back to 0.
    let liveListeners = 0;
    const countingBus: EventBus = {
      publish: () => {},
      subscribe: (handler) => {
        liveListeners++;
        let active = true;
        const wrapped = (e: AppEvent): void => {
          if (active) handler(e);
        };
        // We must satisfy the EventBus contract: subscribe returns an unsubscribe fn.
        // The bus itself doesn't hold `wrapped` — bridgeRunnerToEventBus holds the unsub.
        void wrapped;
        return () => {
          if (active) {
            active = false;
            liveListeners--;
          }
        };
      },
    };

    const prologue = tagElement('implement-prologue', log);
    const epilogue = recordingEpilogue(log, persisted);
    const branches = [[doneBranch(t1, log)]];

    const element = createParallelImplementElement(
      plan(prologue, epilogue, [[t1]]),
      baseConfig({ buildWaves: () => branches }, locker, countingBus)
    );
    await element.execute(ctxWith([t1]));

    // All bridged subscriptions (prologue sub-runner, branch runner, epilogue sub-runner) must have
    // self-detached on terminal — zero net listeners left over.
    expect(liveListeners).toBe(0);
  });

  it('returns live-listener count to baseline (0 net) even when the wave is ABORTED mid-flight', async () => {
    // The leak the guaranteed-teardown fix targets: a branch killed by an outer abort that does not
    // deliver a clean terminal must STILL have its bridge + durable-fold subscriptions force-detached
    // by the wave-level finally. Without it, each aborted branch leaves a permanent EventBus closure
    // pinning its runner + forked ctx + trace ring for the whole TUI session.
    const t1 = makeTodoTask({ name: 't1' });
    const t2 = makeTodoTask({ name: 't2' });
    const log: string[] = [];
    const cleanups: string[] = [];
    const persisted: Persisted = { tasks: undefined };
    const ac = new AbortController();

    let liveListeners = 0;
    const countingBus: EventBus = {
      publish: () => {},
      subscribe: () => {
        liveListeners++;
        let active = true;
        return () => {
          if (active) {
            active = false;
            liveListeners--;
          }
        };
      },
    };

    // t1 completes then trips the abort; t2 hangs until killed (never a clean terminal of its own
    // before the kill). After execute() resolves, every per-branch + sub-runner listener must be gone.
    const branches = [[completeThenAbort(t1, log, ac), hangingBranch(t2, log, cleanups)]];

    const element = createParallelImplementElement(
      plan(tagElement('implement-prologue', log), recordingEpilogue(log, persisted), [[t1, t2]]),
      baseConfig({ buildWaves: () => branches, maxConcurrency: 2 }, recordingLocker([]), countingBus)
    );
    const result = await element.execute(ctxWith([t1, t2]), ac.signal);

    expect(result.ok).toBe(false);
    expect(liveListeners).toBe(0);
  });
});

describe('createParallelImplementElement — 2-wave durable fold survives abort of wave 1', () => {
  it('epilogue receives wave-0 task as done and final result is AbortError when wave 1 is aborted', async () => {
    const t1 = makeTodoTask({ name: 't1' }); // wave 0 — completes
    const t2 = makeTodoTask({ name: 't2' }); // wave 1 — hangs until abort
    const log: string[] = [];
    const cleanups: string[] = [];
    const persisted: Persisted = { tasks: undefined };
    const lockLog: string[] = [];
    const locker = recordingLocker(lockLog);
    const bus = stubBus([]);

    const ac = new AbortController();

    // Wave 0: t1 completes immediately and then schedules the outer abort so wave 1 gets killed.
    const wave0Branch: WaveBranch<ImplementCtx> = {
      id: `task-${String(t1.id)}`,
      element: {
        name: `branch-${String(t1.id)}`,
        async execute(ctx): Promise<ElementResult<ImplementCtx>> {
          log.push('branch-t1');
          const done: Task = { ...makeDoneTask({ name: t1.name }), id: t1.id };
          // Defer the abort so wave 0 settles first and its ctx is folded into prologueCtx
          // before wave 1 kicks off.
          queueMicrotask(() => ac.abort());
          return Result.ok({ ctx: { ...ctx, tasks: [done] }, trace: [] });
        },
      },
    };

    const wave1Branch = hangingBranch(t2, log, cleanups);

    // 2-wave plan: wave 0 has t1, wave 1 has t2.
    const waves = [[wave0Branch], [wave1Branch]];

    const prologue = tagElement('implement-prologue', log);
    const epilogue = recordingEpilogue(log, persisted);

    const element = createParallelImplementElement(
      plan(prologue, epilogue, [[t1], [t2]]),
      baseConfig({ buildWaves: () => waves }, locker, bus)
    );
    const result = await element.execute(ctxWith([t1, t2]), ac.signal);

    // The outer result is an AbortError so the sprint stays runnable.
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.error).toBeInstanceOf(AbortError);

    // THE B4 GATE across waves: the epilogue ran and its ctx has t1 durably folded as done.
    expect(log).toContain('epilogue');
    expect(persisted.tasks?.find((t) => t.id === t1.id)?.status).toBe('done');
    // t2 never folded (aborted mid-flight) → stays todo in the overlay.
    expect(persisted.tasks?.find((t) => t.id === t2.id)?.status).toBe('todo');

    // Everything stayed inside the single held lock.
    expect(lockLog).toEqual(['lock-acquire', 'lock-release']);
  });
});

describe('createParallelImplementElement — durable blocks survive the epilogue', () => {
  // These cases run the REAL per-task leaves (`start-attempt` / `settle-attempt`) inside the REAL
  // `buildWorktreeBranch` worktree adapter, over a fake git runner + an in-memory task repository —
  // only the AI-facing gen-eval body is faked. The epilogue is the real `adopt-persisted-blocks` +
  // `save-tasks` pair (what `buildParallelImplementEpilogue` produces), so these prove the fix at
  // the SAME seam production wires it at, not just at the pure `mergeImplementWave` / leaf level.
  const repo: RepoExecConfig = { path: absolutePath('/repos/main'), name: 'main-repo' };
  const PROGRESS = absolutePath('/data/sprints/s1/progress.md');

  const realEpilogue = (taskRepo: BuildWaveBranchesDeps['implement']['taskRepo']): Element<ImplementCtx> =>
    sequential<ImplementCtx>('implement-epilogue', [
      adoptPersistedBlocksLeaf({ taskRepo, logger: noopLogger }),
      saveTasksLeaf<ImplementCtx>({ taskRepo }),
    ]);

  const branchDeps = (git: GitRunner, taskRepo: RecordingTaskRepo, bus: EventBus): BuildWaveBranchesDeps => ({
    implement: {
      gitRunner: git,
      taskRepo,
      appendFile: async () => Result.ok(undefined),
      logger: noopLogger,
      clock: () => FIXED_LATER,
      eventBus: bus,
    } as unknown as ImplementDeps,
    eventBus: bus,
    foldQueue: createFoldQueue(),
  });

  it('a task resumed at its attempt budget stays blocked, and a sibling that already completed keeps its done status', async () => {
    const sprint = makePlannedSprint();
    // Counted attempts already at the cap (one failed, cap lowered to 1) plus a leftover running one:
    // the interrupted attempt is free, so it is the failed one that exhausts the budget.
    const failedOnce = failCurrentAttempt(makeInProgressTaskWithRunningAttempt(), FIXED_LATER, 'failed');
    if (!failedOnce.ok) throw failedOnce.error;
    const leftover = startNextAttempt(failedOnce.value, FIXED_LATER);
    if (!leftover.ok) throw leftover.error;
    const resumed: Task = { ...leftover.value, maxAttempts: 1 };
    const sibling = makeTodoTask({ name: 'sibling' });
    const taskRepo = recordingTaskRepo([sibling, resumed]);
    const git = fakeGitRecordingCwd(); // clean tree throughout — nothing to quarantine.
    const events: AppEvent[] = [];
    const bus = stubBus(events);
    const log: string[] = [];
    const deps = branchDeps(git.runner, taskRepo, bus);

    // Sibling declared FIRST — the sibling-clobber regression this fix also closes only shows up
    // when a completed branch is processed before the branch that fails.
    const siblingBranch = doneBranch(sibling, log);
    const resumedBranch: WaveBranch<ImplementCtx> = {
      id: implementBranchId(resumed.id),
      element: buildWorktreeBranch(
        deps,
        repo,
        resumed,
        worktreePathFor(SPRINT_DIR, resumed.id),
        'ralphctl/s1/wt-resumed',
        PROGRESS,
        () =>
          sequential<ImplementCtx>('task', [
            startAttemptLeaf({ taskRepo, clock: () => FIXED_LATER, logger: noopLogger, eventBus: bus }, resumed.id),
          ])
      ),
    };

    const element = createParallelImplementElement(
      plan(tagElement('implement-prologue', log), realEpilogue(taskRepo), [[sibling, resumed]]),
      baseConfig({ buildWaves: () => [[siblingBranch, resumedBranch]] }, recordingLocker([]), bus)
    );

    const result = await element.execute({ sprintId: sprint.id, sprint, tasks: [sibling, resumed] });

    if (result.ok) throw new Error('expected the run to fail over the exhausted task');
    expect(result.error.error.message).toContain(`Task "${resumed.name}" failed: `);

    const persisted = await taskRepo.findBySprintId(sprint.id);
    expect(persisted.ok).toBe(true);
    if (!persisted.ok) return;
    const persistedResumed = persisted.value.find((t) => t.id === resumed.id) as
      (Task & { blockedReason?: string; blockKind?: string }) | undefined;
    const persistedSibling = persisted.value.find((t) => t.id === sibling.id);

    // Today this comes back `in_progress` and re-blocks/re-notifies on every relaunch.
    expect(persistedResumed?.status).toBe('blocked');
    expect(persistedResumed?.blockKind).toBe('own');
    expect(persistedResumed?.blockedReason).toBe('attempt budget exhausted (maxAttempts=1)');
    // Today the sibling comes back `todo` — clobbered by the failed branch's pre-wave ctx.
    expect(persistedSibling?.status).toBe('done');

    // Exactly one notification for the resume block — no duplicate re-block/re-notify.
    expect(events.filter((e) => e.type === 'task-blocked')).toHaveLength(1);
  });

  it('an abort mid-attempt keeps the attempt the branch opened, so the stopped run can still settle it', async () => {
    const sprint = makePlannedSprint();
    const task = makeTodoTask();
    const taskRepo = recordingTaskRepo([task]);
    const bus = stubBus([]);
    const controller = new AbortController();
    const deps = branchDeps(fakeGitRecordingCwd().runner, taskRepo, bus);

    const branch = buildWorktreeBranch(
      deps,
      repo,
      task,
      worktreePathFor(SPRINT_DIR, task.id),
      'ralphctl/s1/wt-mid-attempt',
      PROGRESS,
      () =>
        sequential<ImplementCtx>('task', [
          startAttemptLeaf({ taskRepo, clock: () => FIXED_LATER, logger: noopLogger, eventBus: bus }, task.id),
          abortLandsIn(`generator-${String(task.id)}`, controller),
        ])
    );
    const element = createParallelImplementElement(
      plan(tagElement('implement-prologue', []), realEpilogue(taskRepo), [[task]]),
      baseConfig(
        { buildWaves: () => [[{ id: implementBranchId(task.id), element: branch }]] },
        recordingLocker([]),
        bus
      )
    );

    const result = await element.execute({ sprintId: sprint.id, sprint, tasks: [task] }, controller.signal);

    expect(result.ok).toBe(false);
    const persisted = await taskRepo.findBySprintId(sprint.id);
    if (!persisted.ok) throw persisted.error;
    const persistedTask = persisted.value.find((t) => t.id === task.id);
    // Rewriting the pre-wave copy here erased the attempt, so the operator-stop settle found nothing.
    expect(persistedTask?.status).toBe('in_progress');
    expect(persistedTask?.attempts.map((a) => a.status)).toEqual(['running']);
  });

  it('a done the fold already persisted survives its branch failing in teardown, so the task never re-runs', async () => {
    const sprint = makePlannedSprint();
    const task = makeTodoTask();
    const taskRepo = recordingTaskRepo([task]);
    const bus = stubBus([]);
    const inner = fakeGitRecordingCwd().runner;
    const git: GitRunner = {
      run: async (cwd, args, runOpts) => {
        if (args[0] === 'worktree' && args[1] === 'remove') throw new Error('worktree remove crashed');
        return inner.run(cwd, args, runOpts);
      },
    };
    const deps = branchDeps(git, taskRepo, bus);
    const done: Task = { ...makeDoneTask({ name: task.name }), id: task.id };
    const settlesDone: Element<ImplementCtx> = {
      name: 'fake-task',
      async execute(ctx) {
        return Result.ok({
          ctx: { ...ctx, tasks: (ctx.tasks ?? []).map((t) => (t.id === task.id ? done : t)) },
          trace: [],
        });
      },
    };
    const branch = buildWorktreeBranch(
      deps,
      repo,
      task,
      worktreePathFor(SPRINT_DIR, task.id),
      'ralphctl/s1/wt-folded',
      PROGRESS,
      () => settlesDone
    );
    const element = createParallelImplementElement(
      plan(tagElement('implement-prologue', []), realEpilogue(taskRepo), [[task]]),
      baseConfig(
        { buildWaves: () => [[{ id: implementBranchId(task.id), element: branch }]] },
        recordingLocker([]),
        bus
      )
    );
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});

    await element.execute({ sprintId: sprint.id, sprint, tasks: [task] });
    quiet.mockRestore();

    expect(taskRepo.saved.map((t) => t.status)).toEqual(['done']);
    const persisted = await taskRepo.findBySprintId(sprint.id);
    if (!persisted.ok) throw persisted.error;
    // The commit is on the sprint branch; rewriting the pre-wave todo would run the task a second time.
    expect(persisted.value.find((t) => t.id === task.id)?.status).toBe('done');
  });

  it('a dependent of a prerequisite whose branch failed without settling stays todo, never blocked upstream', async () => {
    const sprint = makePlannedSprint();
    const prerequisite = makeTodoTask({ name: 'prerequisite' });
    const dependent = makeTodoTask({ name: 'dependent', dependsOn: [prerequisite.id] });
    const taskRepo = recordingTaskRepo([prerequisite, dependent]);
    const bus = stubBus([]);
    const deps = branchDeps(fakeGitRecordingCwd().runner, taskRepo, bus);

    // A non-fatal failure before the prerequisite settles — e.g. its worktree could not be set up.
    const failedPrerequisite: WaveBranch<ImplementCtx> = {
      id: implementBranchId(prerequisite.id),
      element: {
        name: `branch-${String(prerequisite.id)}`,
        async execute(): Promise<ElementResult<ImplementCtx>> {
          const error = new StorageError({ subCode: 'io', message: 'worktree add failed' });
          return Result.error({
            error,
            trace: [{ elementName: 'worktree-setup', status: 'failed', durationMs: 0, error }],
          });
        },
      },
    };
    const gatedDependent: WaveBranch<ImplementCtx> = {
      id: implementBranchId(dependent.id),
      element: buildWorktreeBranch(
        deps,
        repo,
        dependent,
        worktreePathFor(SPRINT_DIR, dependent.id),
        'ralphctl/s1/wt-dependent',
        PROGRESS,
        () => sequential<ImplementCtx>('task', [dependencyGateLeaf({ taskRepo, logger: noopLogger }, dependent.id)])
      ),
    };

    const element = createParallelImplementElement(
      plan(tagElement('implement-prologue', []), realEpilogue(taskRepo), [[prerequisite], [dependent]]),
      baseConfig({ buildWaves: () => [[failedPrerequisite], [gatedDependent]] }, recordingLocker([]), bus)
    );

    await element.execute({ sprintId: sprint.id, sprint, tasks: [prerequisite, dependent] });

    const persisted = await taskRepo.findBySprintId(sprint.id);
    if (!persisted.ok) throw persisted.error;
    // A block here would strand the dependent: the prerequisite never blocks, so nothing re-arms it.
    expect(persisted.value.find((t) => t.id === dependent.id)?.status).toBe('todo');
  });

  it('an abort landing after settle already persisted a block keeps the block AND its stash pointer', async () => {
    const sprint = makePlannedSprint();
    const task = makeTodoTask();
    const taskRepo = recordingTaskRepo([task]);
    const git = fakeGitRecordingCwd({ dirty: true }); // a rejected diff is sitting in the worktree.
    const bus = stubBus([]);
    const wt = worktreePathFor(SPRINT_DIR, task.id);
    const controller = new AbortController();
    const deps = branchDeps(git.runner, taskRepo, bus);

    const branch = buildWorktreeBranch(deps, repo, task, wt, 'ralphctl/s1/wt-abort', PROGRESS, () =>
      sequential<ImplementCtx>('task', [
        startAttemptLeaf({ taskRepo, clock: () => FIXED_LATER, logger: noopLogger, eventBus: bus }, task.id),
        turnEndedBlocked('verify red'),
        settleAttemptLeaf(
          { taskRepo, clock: () => FIXED_LATER, logger: noopLogger, gitRunner: git.runner, eventBus: bus },
          { cwd: wt },
          task.id
        ),
        abortLandsIn(`append-learnings-${String(task.id)}`, controller),
      ])
    );

    const element = createParallelImplementElement(
      plan(tagElement('implement-prologue', []), realEpilogue(taskRepo), [[task]]),
      baseConfig(
        { buildWaves: () => [[{ id: implementBranchId(task.id), element: branch }]] },
        recordingLocker([]),
        bus
      )
    );

    const result = await element.execute({ sprintId: sprint.id, sprint, tasks: [task] }, controller.signal);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.error).toBeInstanceOf(AbortError);

    const persisted = await taskRepo.findBySprintId(sprint.id);
    expect(persisted.ok).toBe(true);
    if (!persisted.ok) return;
    const persistedTask = persisted.value.find((t) => t.id === task.id);

    // Today this comes back `todo` — both the block and the stash pointer are lost.
    expect(persistedTask?.status).toBe('blocked');
    expect(persistedTask?.quarantinedDiff?.stashMessage).toBe(quarantineStashMessage(sprint.id, task.id));
  });
});
