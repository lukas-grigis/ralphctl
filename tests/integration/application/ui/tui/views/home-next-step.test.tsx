/** Home's cursor starts on the next step and ↵ performs it, whatever the menu looked like while state was loading. */

import { describe, expect, it } from 'vitest';
import { Result } from '@src/domain/result.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import type { Task } from '@src/domain/entity/task.ts';
import { markTaskBlocked } from '@src/domain/entity/task-lifecycle.ts';
import type { ViewEntry } from '@src/application/ui/tui/runtime/router.tsx';
import { HomeView } from '@src/application/ui/tui/views/home-view.tsx';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import { DEFAULT_SETTINGS } from '@src/business/settings/defaults.ts';
import {
  makeActiveSprint,
  makeDoneSprint,
  makeDraftSprint,
  makeProject,
  makeTodoTask,
} from '@tests/fixtures/domain.ts';
import { renderView, waitForViewReady } from '@tests/integration/application/ui/tui/_harness.tsx';
import { ENTER } from '@tests/integration/application/ui/tui/_keys.ts';
import { waitForPredicate } from '@tests/integration/application/ui/tui/_wait.ts';

const project = makeProject({ displayName: 'Mainline' });

interface MountOptions {
  readonly projects: boolean;
  readonly sprint?: Sprint;
  readonly tasks?: readonly Task[];
  readonly pullRequestUrl?: string;
}

const mount = (opts: MountOptions) => {
  const routes: string[] = [];
  const entries: ViewEntry[] = [];
  const { sprint } = opts;
  const deps = {
    projectRepo: {
      list: async () => Result.ok(opts.projects ? [project] : []),
      findById: async () => Result.ok(project),
    },
    sprintRepo: {
      list: async () => Result.ok(sprint === undefined ? [] : [sprint]),
      findById: async () => Result.ok(sprint),
    },
    taskRepo: { findBySprintId: async () => Result.ok([...(opts.tasks ?? [])]) },
    sprintExecutionRepo: { findById: async () => Result.ok({ pullRequestUrl: opts.pullRequestUrl ?? null }) },
    findLiveSprintOwner: { execute: async () => Result.ok(undefined) },
    settingsRepo: {
      path: '/tmp/test-settings.json',
      exists: async () => Result.ok(true),
      load: async () => Result.ok(DEFAULT_SETTINGS),
    },
    versionChecker: async () => null,
  } as unknown as AppDeps;
  const { result } = renderView(<HomeView />, {
    deps,
    initial: { id: 'home' },
    ...(opts.projects
      ? {
          selection: {
            projectId: project.id,
            projectLabel: project.displayName,
            ...(sprint !== undefined ? { sprintId: sprint.id, sprintLabel: sprint.name } : {}),
          },
        }
      : {}),
    onRoute: (entry) => {
      routes.push(entry.id);
      entries.push(entry);
    },
  });
  return { result, routes, entries };
};

describe('Home — ↵ does the next step', () => {
  it.each<[string, Parameters<typeof mount>[0], string, string]>([
    ['no project', { projects: false }, '▸ Create a project', 'create-project'],
    ['an empty sprint', { projects: true, sprint: makeDraftSprint() }, '▸ Add a ticket', 'add-ticket'],
    ['a closed sprint', { projects: true, sprint: makeDoneSprint() }, '▸ Create PR', 'create-pr'],
  ])('with %s', async (_name, opts, row, destination) => {
    const { result, routes } = mount(opts);
    await waitForViewReady(result, (f) => f.includes(row));
    result.stdin.write(ENTER);
    await waitForPredicate(() => routes.at(-1) === destination, { label: `route to ${destination}` });
  });

  it('offers a new sprint once the closed one has its pull request', async () => {
    const { result } = mount({
      projects: true,
      sprint: makeDoneSprint(),
      pullRequestUrl: 'https://github.com/o/r/pull/7',
    });
    await waitForViewReady(result, (f) => f.includes('▸ Create a new sprint'));
    expect(result.lastFrame()).not.toContain('Create PR');
  });

  it('opens the sprint on its first blocked task, so the u it names works at once', async () => {
    const blocked = markTaskBlocked(makeTodoTask(), 'stuck', 'own');
    if (!blocked.ok) throw blocked.error;
    const sprint = makeActiveSprint();
    const { result, entries } = mount({ projects: true, sprint, tasks: [blocked.value] });
    await waitForViewReady(result, (f) => f.includes('▸ Unblock 1 blocked task'));
    result.stdin.write(ENTER);
    await waitForPredicate(() => entries.at(-1)?.id === 'sprint-detail', { label: 'route to sprint-detail' });
    expect(entries.at(-1)?.props).toEqual({ sprintId: sprint.id, focusBlocked: true });
  });

  it('advertises only keys that do something on the root screen', async () => {
    const { result } = mount({ projects: false });
    await waitForViewReady(result, (f) => f.includes('▸ Create a project'));
    expect(result.lastFrame()).toContain('↵ select');
    expect(result.lastFrame()).not.toContain('esc back');
  });
});
