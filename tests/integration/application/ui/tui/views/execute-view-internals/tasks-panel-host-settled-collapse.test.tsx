/** Once a run has ended its task cards start closed; space opens one and esc closes it again. */

import React from 'react';
import { Box } from 'ink';
import type { render } from 'ink-testing-library';
import { describe, expect, it, vi } from 'vitest';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import { ScrollRegion } from '@src/application/ui/tui/components/scroll-region.tsx';
import { useOverlayState } from '@src/application/ui/tui/runtime/ui-state-context.tsx';
import { RunResult } from '@src/application/ui/tui/views/execute-view-internals/run-result.tsx';
import { TasksPanelHost } from '@src/application/ui/tui/views/execute-view-internals/tasks-panel-host.tsx';
import type { BucketedExecution } from '@src/application/ui/tui/runtime/bucket-task-signals.ts';
import type { SessionDescriptor } from '@src/application/ui/tui/runtime/session-manager.ts';
import type { IsoTimestamp } from '@src/domain/value/iso-timestamp.ts';
import { renderView, waitForViewReady } from '@tests/integration/application/ui/tui/_harness.tsx';
import { DOWN, ESC } from '@tests/integration/application/ui/tui/_keys.ts';
import { waitForPredicate } from '@tests/integration/application/ui/tui/_wait.ts';

const at = '2026-01-01T00:00:01.000Z' as IsoTimestamp;
const SIGNAL = 'renamed the greeting helper';
const NOTE = 'note that belongs to no task';

const bucketedWith = (status: 'running' | 'completed'): BucketedExecution => ({
  tasks: [
    {
      id: 'task-1',
      status,
      subSteps: [],
      evaluations: [],
      signals: [{ type: 'change', text: SIGNAL, timestamp: at }],
      genEvalRound: 1,
    },
  ],
  orphanSignals: [{ type: 'note', text: NOTE, timestamp: at }],
});

const descriptor = (status: 'running' | 'completed'): SessionDescriptor => ({
  id: 'sess-collapse',
  flowId: 'implement',
  title: 'Implement — Demo',
  status,
  startedAt: 0,
  trace: [],
  taskNames: new Map([['task-1', 'Say hello']]),
});

const host = (status: 'running' | 'completed'): React.JSX.Element => (
  <TasksPanelHost
    bucketed={bucketedWith(status)}
    descriptor={descriptor(status)}
    isRunning={status === 'running'}
    maxSignalsPerTask={8}
    maxTasks={5}
    inputActive
    now={2000}
    taskState={undefined}
  />
);

const NEXT = { steps: [], forensics: [] };

const deps = { eventBus: { publish: vi.fn(), subscribe: () => () => undefined } } as unknown as AppDeps;
const mount = (status: 'running' | 'completed'): ReturnType<typeof render> =>
  renderView(host(status), { deps, initial: { id: 'execute' } }).result;

const Page = (): React.JSX.Element => {
  const taskOpen = useOverlayState().escapeClaimed;
  return (
    <Box height={8} flexDirection="column">
      <ScrollRegion suppressArrows={!taskOpen}>
        <RunResult
          descriptor={descriptor('completed')}
          tasksDone={1}
          tasksTotal={1}
          tasksBlocked={0}
          elapsed="3s"
          taskOpen={taskOpen}
          nextSteps={NEXT}
        />
        {host('completed')}
      </ScrollRegion>
    </Box>
  );
};

describe('TasksPanelHost — settled runs start collapsed', () => {
  it('scrolls to the opened task on a short terminal, and back to the result when it closes', async () => {
    const { result } = renderView(<Page />, { deps, initial: { id: 'execute' } });
    await waitForViewReady(result, (f) => f.includes('Implement finished'));

    result.stdin.write(' ');
    await waitForPredicate(() => !(result.lastFrame() ?? '').includes('Implement finished'));

    for (let i = 0; i < 12; i += 1) result.stdin.write(DOWN);
    await waitForPredicate(() => (result.lastFrame() ?? '').includes(SIGNAL));

    result.stdin.write(ESC);
    await waitForPredicate(() => (result.lastFrame() ?? '').includes('Implement finished'));
  });

  it('keeps the live card open', async () => {
    const result = mount('running');
    await waitForViewReady(result, (f) => f.includes(SIGNAL));
    expect(result.lastFrame() ?? '').toContain(NOTE);
  });

  it('shows one row per task and nothing else, then opens and closes on space / esc', async () => {
    const result = mount('completed');
    await waitForViewReady(result, (f) => f.includes('Say hello'));
    expect(result.lastFrame() ?? '').not.toContain(SIGNAL);
    expect(result.lastFrame() ?? '').not.toContain(NOTE);

    result.stdin.write(' ');
    await waitForPredicate(() => (result.lastFrame() ?? '').includes(SIGNAL));
    expect(result.lastFrame() ?? '').toContain(NOTE);

    result.stdin.write(ESC);
    await waitForPredicate(() => !(result.lastFrame() ?? '').includes(SIGNAL));
    expect(result.lastFrame() ?? '').toContain('Say hello');
  });
});
