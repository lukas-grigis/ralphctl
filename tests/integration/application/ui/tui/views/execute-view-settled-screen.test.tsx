/** What the Execute view shows, and where its keys lead, once the run it follows has ended. */

import React from 'react';
import { Text } from 'ink';
import { describe, expect, it, vi } from 'vitest';
import { ExecuteView } from '@src/application/ui/tui/views/execute-view.tsx';
import { useRouter } from '@src/application/ui/tui/runtime/router.tsx';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import type { EventBus } from '@src/business/observability/event-bus.ts';
import type { Runner, RunnerEvent, RunnerStatus } from '@src/application/chain/run/runner.ts';
import { createSessionManager, type SessionManager } from '@src/application/ui/tui/runtime/session-manager.ts';
import type { ProjectId } from '@src/domain/value/id/project-id.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import { InvalidStateError } from '@src/domain/value/error/invalid-state-error.ts';
import { makeReviewSprint } from '@tests/fixtures/domain.ts';
import { ENTER, tick } from '@tests/integration/application/ui/tui/_keys.ts';
import { waitForPredicate } from '@tests/integration/application/ui/tui/_wait.ts';
import { renderView, waitForViewReady } from '@tests/integration/application/ui/tui/_harness.tsx';

const SPRINT_ID = '01933fbb-3333-7000-8000-0000000000cc' as unknown as SprintId;
const PROJECT_ID = 'project-settled-screen' as unknown as ProjectId;

const eventBus = { publish: vi.fn(), subscribe: () => () => undefined } as unknown as EventBus;

const deps = (): AppDeps =>
  ({
    eventBus,
    sprintRepo: { findById: vi.fn().mockResolvedValue({ ok: true, value: makeReviewSprint() }) },
    sprintExecutionRepo: { findById: vi.fn().mockResolvedValue({ ok: false }) },
    taskRepo: {
      findById: vi.fn().mockResolvedValue({ ok: false }),
      findBySprintId: vi.fn().mockResolvedValue({ ok: true, value: [] }),
    },
  }) as unknown as AppDeps;

interface DrivenRunner {
  readonly runner: Runner<unknown>;
  readonly settle: (status: 'completed' | 'failed') => void;
}

const drivenRunner = (id: string, initial: RunnerStatus): DrivenRunner => {
  let status = initial;
  const listeners = new Set<(event: RunnerEvent<unknown>) => void>();
  const runner = {
    id,
    get status(): RunnerStatus {
      return status;
    },
    ctx: {},
    trace: [],
    subscribe: (fn: (event: RunnerEvent<unknown>) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    start: vi.fn(),
    abort: vi.fn(),
  } as unknown as Runner<unknown>;
  return {
    runner,
    settle: (next) => {
      status = next;
      const event: RunnerEvent<unknown> =
        next === 'completed'
          ? { type: 'completed', ctx: {} }
          : {
              type: 'failed',
              error: new InvalidStateError({
                entity: 'sprint',
                currentState: 'draft',
                attemptedAction: 'create',
                message: 'the sprint could not be saved',
              }),
            };
      for (const fn of [...listeners]) fn(event);
    },
  };
};

const RouteProbe = (): React.JSX.Element => {
  const router = useRouter();
  return <Text>STACK:{router.stack.map((e) => e.id).join('>')}</Text>;
};

const mount = (
  sessions: SessionManager,
  sessionId: string,
  size?: { readonly columns: number; readonly rows: number }
): ReturnType<typeof renderView> =>
  renderView(
    <>
      <RouteProbe />
      <ExecuteView />
    </>,
    { deps: deps(), initial: { id: 'execute', props: { sessionId } }, sessions, ...(size ? { size } : {}) }
  );

const registerSettled = (
  status: 'completed' | 'failed' | 'aborted',
  flowId = 'implement',
  title = 'Implement — Demo Sprint'
): SessionManager => {
  const sessions = createSessionManager();
  sessions.register({
    runner: drivenRunner('r-done', status).runner,
    flowId,
    title,
    pinnedProjectId: PROJECT_ID,
    pinnedSprintId: SPRINT_ID,
    pinnedSprintLabel: 'Demo Sprint',
  });
  return sessions;
};

const lineOf = (frame: string, needle: string): number => frame.split('\n').findIndex((l) => l.includes(needle));

describe('Execute view — settled screen', () => {
  it('puts the outcome and the next steps above everything else', async () => {
    const { result } = mount(registerSettled('completed'), 'r-done');
    await waitForViewReady(result, (f) => f.includes('◆ Review'));
    const frame = result.lastFrame() ?? '';
    expect(frame).toContain('✓ Implement finished');
    expect(lineOf(frame, 'Implement finished')).toBeGreaterThan(lineOf(frame, '▣'));
    expect(lineOf(frame, '◆ Review')).toBeLessThan(lineOf(frame, '· Tasks'));
    expect(lineOf(frame, '· Tasks')).toBeLessThan(lineOf(frame, 'Run details'));
  });

  it('says nothing about tasks when the flow had none', async () => {
    const { result } = mount(registerSettled('completed', 'refine', 'Refine — Demo Sprint'), 'r-done');
    await waitForViewReady(result, (f) => f.includes('Refine finished'));
    expect(result.lastFrame() ?? '').not.toContain('0/0');
    expect(result.lastFrame() ?? '').not.toMatch(/0 of 0/);
  });

  it.each([
    ['completed', 'r flows', 'r re-run'],
    ['failed', 'r re-run', 'r flows'],
    ['aborted', 'r re-run', 'r flows'],
  ] as const)('after a %s run the footer reads "%s"', async (status, shown, hidden) => {
    const { result } = mount(registerSettled(status), 'r-done');
    await waitForViewReady(result, (f) => f.includes('↵ home'));
    const footer = (result.lastFrame() ?? '').split('\n').find((l) => l.includes('↵ home')) ?? '';
    expect(footer).toContain(shown);
    expect(footer).not.toContain(hidden);
  });

  it('r leaves Home underneath Flows, so esc has somewhere to go', async () => {
    const { result } = mount(registerSettled('completed'), 'r-done');
    await waitForViewReady(result, (f) => f.includes('Implement finished'));
    result.stdin.write('r');
    await waitForPredicate(() => (result.lastFrame() ?? '').includes('STACK:home>flows'));
  });
});

describe('Execute view — create-sprint', () => {
  const registerCreateSprint = (initial: RunnerStatus): { sessions: SessionManager; driven: DrivenRunner } => {
    const sessions = createSessionManager();
    const driven = drivenRunner('r-create', initial);
    sessions.register({ runner: driven.runner, flowId: 'create-sprint', title: 'Create sprint — Demo' });
    return { sessions, driven };
  };

  it('goes straight Home when the run completes on screen, without a settled frame in between', async () => {
    const { sessions, driven } = registerCreateSprint('running');
    const { result } = mount(sessions, 'r-create');
    await waitForViewReady(result, (f) => f.includes('Create sprint — Demo'));
    driven.settle('completed');
    await waitForPredicate(() => (result.lastFrame() ?? '').includes('STACK:home'));
    const everything = result.frames.join('\n');
    expect(everything).not.toContain('Create sprint finished');
    expect(everything).not.toContain('[COMPLETED]');
  });

  it('keeps the settled screen when the run fails', async () => {
    const { sessions, driven } = registerCreateSprint('running');
    const { result } = mount(sessions, 'r-create');
    await waitForViewReady(result, (f) => f.includes('Create sprint — Demo'));
    driven.settle('failed');
    await waitForPredicate(() => (result.lastFrame() ?? '').includes('Create sprint failed'));
    expect(result.lastFrame() ?? '').toContain('the sprint could not be saved');
    expect(result.lastFrame() ?? '').toContain('STACK:execute');
  });

  it('still opens a create-sprint run that had already completed', async () => {
    const { sessions } = registerCreateSprint('completed');
    const { result } = mount(sessions, 'r-create');
    await waitForViewReady(result, (f) => f.includes('Create sprint finished'));
    await tick();
    expect(result.lastFrame() ?? '').toContain('STACK:execute');
    result.stdin.write(ENTER);
    await waitForPredicate(() => (result.lastFrame() ?? '').includes('STACK:home'));
  });

  it('names the flow in the breadcrumb', async () => {
    const { sessions } = registerCreateSprint('running');
    const { result } = mount(sessions, 'r-create');
    await waitForViewReady(result, (f) => f.includes('Create sprint — Demo'));
    const frame = result.lastFrame() ?? '';
    expect(frame).not.toContain('Implement');
    expect(frame.split('\n').some((l) => /^\s+Create sprint\s*$/.test(l))).toBe(true);
  });
});
