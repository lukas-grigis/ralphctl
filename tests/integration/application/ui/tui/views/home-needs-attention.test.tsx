/**
 * Home's NEEDS ATTENTION group: an interrupted task leads the menu with its attempt and age, a run
 * parked on a prompt reads [WAITING], and a sprint another live process owns shows neither.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Result } from '@src/domain/result.ts';
import { HomeView } from '@src/application/ui/tui/views/home-view.tsx';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import type { Task } from '@src/domain/entity/task.ts';
import type { Runner } from '@src/application/chain/run/runner.ts';
import type { LiveSprintOwner } from '@src/business/runs/find-live-sprint-owner.ts';
import { DEFAULT_SETTINGS } from '@src/business/settings/defaults.ts';
import { createSessionManager } from '@src/application/ui/tui/runtime/session-manager.ts';
import { createPromptQueue } from '@src/application/ui/tui/prompts/prompt-queue.ts';
import {
  absolutePath,
  makeActiveSprint,
  makeInProgressTaskWithRunningAttempt,
  makeProject,
  makeTodoTask,
} from '@tests/fixtures/domain.ts';
import { renderView, waitForViewReady } from '@tests/integration/application/ui/tui/_harness.tsx';
import type * as SpinnerModule from '@src/application/ui/tui/runtime/use-spinner-frame.ts';

// A frozen spinner keeps the 30s clock advance below from replaying ~330 spinner renders.
vi.mock('@src/application/ui/tui/runtime/use-spinner-frame.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof SpinnerModule>()),
  useSpinnerFrame: () => 0,
}));

const project = makeProject({ displayName: 'Mainline' });
const sprint = makeActiveSprint();
const task = makeInProgressTaskWithRunningAttempt();

const depsWith = (owner: LiveSprintOwner | undefined, tasks: readonly Task[] = [task]): AppDeps =>
  ({
    projectRepo: {
      async list() {
        return Result.ok([project]);
      },
      async findById() {
        return Result.ok(project);
      },
    },
    sprintRepo: {
      async list() {
        return Result.ok([sprint]);
      },
      async findById() {
        return Result.ok(sprint);
      },
    },
    taskRepo: {
      async findBySprintId() {
        return Result.ok([...tasks]);
      },
    },
    settingsRepo: {
      path: '/tmp/test-settings.json',
      async exists() {
        return Result.ok(true);
      },
      async load() {
        return Result.ok(DEFAULT_SETTINGS);
      },
    },
    versionChecker: async () => null,
    findLiveSprintOwner: { execute: () => Promise.resolve(Result.ok(owner)) },
    detectInterruptedRuns: { execute: () => Promise.resolve(Result.ok([])) },
    dismissInterruptedRuns: { execute: () => Promise.resolve(Result.ok(undefined)) },
    gitRunner: { run: () => Promise.reject(new Error('no git in this test')) },
    storage: { dataRoot: absolutePath('/nonexistent-data-root') },
    eventBus: { publish: vi.fn(), subscribe: () => () => undefined },
  }) as unknown as AppDeps;

const mount = (owner: LiveSprintOwner | undefined, extra: Partial<Parameters<typeof renderView>[1]> = {}) =>
  renderView(<HomeView />, {
    deps: depsWith(owner),
    initial: { id: 'home' },
    selection: {
      projectId: project.id,
      projectLabel: project.displayName,
      sprintId: sprint.id,
      sprintLabel: sprint.name,
    },
    ...extra,
  }).result;

afterEach(() => vi.useRealTimers());

describe('Home — needs attention', () => {
  it('leads the menu with the interrupted task, its attempt and age', async () => {
    const result = mount(undefined);
    await waitForViewReady(result, (f) => f.includes('[INTERRUPTED]'));
    const frame = result.lastFrame() ?? '';
    expect(frame).toContain('NEEDS ATTENTION');
    expect(frame).toMatch(/\[INTERRUPTED\] do-the-work · attempt 1 · /);
    expect(frame).toContain('[i]');
    expect(frame.indexOf('NEEDS ATTENTION')).toBeLessThan(frame.indexOf('WORK'));
    // The cursor lands on it, so its resume hint is on screen.
    expect(frame).toContain('↵ resumes Implement');
  });

  it('shows nothing interrupted while another live process owns the sprint', async () => {
    const result = mount({ pid: 4321, via: 'run-record' });
    await waitForViewReady(result, (f) => f.includes('WORK'));
    await new Promise((r) => setTimeout(r, 80));
    expect(result.lastFrame() ?? '').not.toContain('[INTERRUPTED]');
  });

  it('says another process works the sprint instead of offering Implement, even before any task has started', async () => {
    const deps = depsWith({ pid: 4321, via: 'lock' }, [makeTodoTask()]);
    const result = mount(undefined, { deps });
    await waitForViewReady(result, (f) => f.includes('pid 4321'));
    const frame = (result.lastFrame() ?? '').replace(/\s+/g, ' ');
    expect(frame).toContain('Another ralphctl (pid 4321) is working on this sprint.');
    expect(frame).not.toContain('Implement —');
  });

  it('offers Implement again, with fresh counts, once the other process is gone', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let owner: LiveSprintOwner | undefined = { pid: 4321, via: 'lock' };
    const tasks: Task[] = [makeTodoTask(), makeTodoTask()];
    const deps = {
      ...depsWith(undefined),
      taskRepo: { findBySprintId: async () => Result.ok([...tasks]) },
      findLiveSprintOwner: { execute: () => Promise.resolve(Result.ok(owner)) },
    } as unknown as AppDeps;
    const result = mount(undefined, { deps });
    const until = async (needle: string): Promise<void> => {
      for (let i = 0; i < 5000 && !(result.lastFrame() ?? '').includes(needle); i++) {
        await new Promise((r) => setImmediate(r));
      }
      expect(result.lastFrame() ?? '').toContain(needle);
    };
    await until('pid 4321');
    owner = undefined;
    tasks.pop();
    await vi.advanceTimersByTimeAsync(5_000);
    await until('▸ Implement — 1 task to build');
    expect(result.lastFrame() ?? '').not.toContain('pid 4321');
  });

  it('lists a run parked on a prompt as [WAITING] and opens it', async () => {
    const sessions = createSessionManager();
    sessions.register({
      runner: {
        id: 'r-w',
        status: 'running',
        ctx: {},
        trace: [],
        subscribe: () => () => undefined,
        start: vi.fn(),
        abort: vi.fn(),
      } as unknown as Runner<unknown>,
      flowId: 'refine',
      title: 'Refine — Mainline',
    });
    const queue = createPromptQueue();
    queue.enqueue({ kind: 'confirm', message: 'Proceed?', sessionId: 'r-w', resolve: vi.fn(), reject: vi.fn() });
    const result = mount({ pid: 1, via: 'run-record' }, { sessions, queue });
    await waitForViewReady(result, (f) => f.includes('[WAITING]'));
    const frame = result.lastFrame() ?? '';
    expect(frame).toContain('[WAITING] Refine — Mainline');
    expect(frame).toContain('NEEDS ATTENTION');
  });

  it("keeps counting a [WAITING] run's age while Home stays open", async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const sessions = createSessionManager();
    sessions.register({
      runner: {
        id: 'r-age',
        status: 'running',
        ctx: {},
        trace: [],
        subscribe: () => () => undefined,
        start: vi.fn(),
        abort: vi.fn(),
      } as unknown as Runner<unknown>,
      flowId: 'refine',
      title: 'Refine — Mainline',
    });
    const queue = createPromptQueue();
    queue.enqueue({ kind: 'confirm', message: 'Proceed?', sessionId: 'r-age', resolve: vi.fn(), reject: vi.fn() });
    const result = mount({ pid: 1, via: 'run-record' }, { sessions, queue });
    // Fake timers stall the harness's polling helpers; spin on setImmediate instead, and fail loudly if it never loads.
    const until = async (needle: string): Promise<void> => {
      for (let i = 0; i < 5000 && !(result.lastFrame() ?? '').includes(needle); i++) {
        await new Promise((r) => setImmediate(r));
      }
      expect(result.lastFrame() ?? '').toContain(needle);
    };
    await until('[WAITING]');
    // Let the remaining async loads land so nothing but the clock tick can re-render the rows.
    for (let i = 0; i < 200; i++) await new Promise((r) => setImmediate(r));
    expect(result.lastFrame() ?? '').toContain('Refine — Mainline · <1m');
    // The clock moves 30s but no tick has fired: the label must still be stale, so the next change proves the tick.
    // (advancing 30s of fake timers then moves the clock a further 30s — 60s in total, one minute.)
    vi.setSystemTime(Date.now() + 30_000);
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    expect(result.lastFrame() ?? '').toContain('Refine — Mainline · <1m');
    await vi.advanceTimersByTimeAsync(30_000);
    await until('Refine — Mainline · 1m');
  });

  it.each([
    [80, 24],
    [100, 30],
  ])('keeps the WORK group above the fold at %i x %i', async (columns, rows) => {
    const result = mount({ pid: 1, via: 'run-record' }, { size: { columns, rows } });
    await waitForViewReady(result, (f) => f.includes('WORK'));
    const frame = result.lastFrame() ?? '';
    expect(frame).toContain('Start a flow');
    expect(frame).toContain('ralphctl');
  });

  it('shows every menu group when the terminal is tall enough', async () => {
    const result = mount({ pid: 1, via: 'run-record' }, { size: { columns: 140, rows: 50 } });
    await waitForViewReady(result, (f) => f.includes('WORK'));
    const frame = result.lastFrame() ?? '';
    for (const group of ['WORK', 'OBSERVE', 'SYSTEM']) expect(frame).toContain(group);
    expect(frame).toContain('Housekeeping');
  });
});
