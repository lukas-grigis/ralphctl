/**
 * On an 80x24 terminal the Home and Flows menus are taller than the page. The focused row has to
 * stay on screen at every step of a walk through the whole menu, in both directions.
 */

import React from 'react';
import { Box } from 'ink';
import { describe, expect, it } from 'vitest';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import { DEFAULT_SETTINGS } from '@src/business/settings/defaults.ts';
import { Result } from '@src/domain/result.ts';
import { NotFoundError } from '@src/domain/value/error/not-found-error.ts';
import { FlowsView } from '@src/application/ui/tui/views/flows-view.tsx';
import { HomeView } from '@src/application/ui/tui/views/home-view.tsx';
import { makePlannedSprint, makeProject, makeTodoTask } from '@tests/fixtures/domain.ts';
import { DOWN, tick, UP } from '@tests/integration/application/ui/tui/_keys.ts';
import { renderView, waitForViewReady } from '@tests/integration/application/ui/tui/_harness.tsx';

const size = { columns: 80, rows: 24 };

const mount = async (
  view: React.JSX.Element,
  id: 'home' | 'flows'
): Promise<{ readonly press: (key: string) => Promise<string> }> => {
  const project = makeProject();
  const sprint = { ...makePlannedSprint(), projectId: project.id };
  const deps = {
    projectRepo: { list: async () => Result.ok([project]), findById: async () => Result.ok(project) },
    sprintRepo: { list: async () => Result.ok([sprint]), findById: async () => Result.ok(sprint) },
    sprintExecutionRepo: {
      findById: async () => Result.error(new NotFoundError({ entity: 'sprint-execution', id: 'none' })),
    },
    taskRepo: { findBySprintId: async () => Result.ok([makeTodoTask()]) },
    settingsRepo: {
      path: '/tmp/settings.json',
      exists: async () => Result.ok(true),
      load: async () => Result.ok(DEFAULT_SETTINGS),
      save: async () => Result.ok(undefined),
    },
    versionChecker: async () => null,
  } as unknown as AppDeps;
  const { result } = renderView(
    <Box height={size.rows} flexDirection="column">
      {view}
    </Box>,
    { deps, initial: { id }, selection: { projectId: project.id, sprintId: sprint.id }, size }
  );
  await waitForViewReady(result, (f) => f.includes('▸ Implement'));
  return {
    press: async (key) => {
      result.stdin.write(key);
      await tick(40);
      return result.lastFrame() ?? '';
    },
  };
};

// Anchored to the line start, so the state card's own bordered `▸` does not count as the cursor.
const cursorRow = (frame: string): string | undefined => /^ +▸ (.+?)\s*$/m.exec(frame)?.[1];

const walk = async (press: (key: string) => Promise<string>, key: string, last: string): Promise<readonly string[]> => {
  const seen: string[] = [];
  for (let i = 0; i < 40; i++) {
    const frame = await press(key);
    const row = cursorRow(frame);
    expect(row, `no cursor on screen after press ${String(i + 1)}:\n${frame}`).toBeDefined();
    seen.push(row!);
    if (row!.startsWith(last)) return seen;
  }
  throw new Error(`never reached "${last}": ${seen.join(' | ')}`);
};

describe('menu cursor at 80x24', () => {
  it('stays visible through the whole Home menu', async () => {
    const { press } = await mount(<HomeView />, 'home');
    const down = await walk(press, DOWN, 'Housekeeping');
    expect(new Set(down).size).toBeGreaterThan(10);
    await walk(press, UP, 'Implement');
  });

  it('stays visible through the Flows menu, also with every flow shown', async () => {
    const { press } = await mount(<FlowsView />, 'flows');
    await walk(press, DOWN, 'Export requirements');
    await walk(press, UP, 'Implement');
    expect(cursorRow(await press('v'))).toBe('Implement');
    await walk(press, DOWN, 'Export requirements');
    await walk(press, UP, 'Implement');
  });
});
