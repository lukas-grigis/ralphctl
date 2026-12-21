/** Home's cursor starts on the next step and ↵ performs it, whatever the menu looked like while state was loading. */

import { describe, expect, it } from 'vitest';
import { Result } from '@src/domain/result.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import { HomeView } from '@src/application/ui/tui/views/home-view.tsx';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import { DEFAULT_SETTINGS } from '@src/business/settings/defaults.ts';
import { makeDoneSprint, makeDraftSprint, makeProject } from '@tests/fixtures/domain.ts';
import { renderView, waitForViewReady } from '@tests/integration/application/ui/tui/_harness.tsx';
import { ENTER } from '@tests/integration/application/ui/tui/_keys.ts';
import { waitForPredicate } from '@tests/integration/application/ui/tui/_wait.ts';

const project = makeProject({ displayName: 'Mainline' });

const mount = (opts: { readonly projects: boolean; readonly sprint?: Sprint }) => {
  const routes: string[] = [];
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
    taskRepo: { findBySprintId: async () => Result.ok([]) },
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
    },
  });
  return { result, routes };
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

  it('advertises only keys that do something on the root screen', async () => {
    const { result } = mount({ projects: false });
    await waitForViewReady(result, (f) => f.includes('▸ Create a project'));
    expect(result.lastFrame()).toContain('↵ select');
    expect(result.lastFrame()).not.toContain('esc back');
  });
});
