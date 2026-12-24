/**
 * `c` / `t` on a focused repository start the detect flows for that repository, after the same
 * Start / Customize / Cancel question the Flows menu asks. The global key handler is mounted, so a
 * key that also navigates away would be caught here.
 */

import { describe, expect, it, vi } from 'vitest';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import { DEFAULT_SETTINGS } from '@src/business/settings/defaults.ts';
import { Result } from '@src/domain/result.ts';
import { ProjectDetailView } from '@src/application/ui/tui/views/project-detail-view.tsx';
import { useGlobalKeys } from '@src/application/ui/tui/runtime/use-global-keys.ts';
import { useOverlayState } from '@src/application/ui/tui/runtime/ui-state-context.tsx';
import { createPromptQueue, type PromptQueue } from '@src/application/ui/tui/prompts/prompt-queue.ts';
import { launchFlow } from '@src/application/ui/shared/launcher.ts';
import { createInMemoryEventBus } from '@src/integration/observability/in-memory-event-bus.ts';
import { makeProject, makeRepository, repositoryId } from '@tests/fixtures/domain.ts';
import { DOWN, tick } from '@tests/integration/application/ui/tui/_keys.ts';
import { waitForPredicate } from '@tests/integration/application/ui/tui/_wait.ts';
import { renderView, waitForViewReady } from '@tests/integration/application/ui/tui/_harness.tsx';

vi.mock(import('@src/application/ui/shared/launcher.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  launchFlow: vi.fn(async () => ({ ok: false as const, reason: 'stubbed launch' })),
}));

const SECOND = repositoryId('01900000-0000-7000-8000-000000000099');

const WithGlobalKeys = (): React.JSX.Element => {
  useGlobalKeys({ disabled: useOverlayState().promptActive });
  return <ProjectDetailView />;
};

const mountOnSecondRepo = async (): Promise<{
  readonly press: (key: string) => void;
  readonly frame: () => string;
  readonly routeIds: () => readonly string[];
  readonly queue: PromptQueue;
}> => {
  vi.mocked(launchFlow).mockClear();
  const project = makeProject({
    repositories: [
      makeRepository(),
      makeRepository({ id: SECOND, slug: 'second', name: 'second-repo', path: '/tmp/2' }),
    ],
  });
  const deps = {
    projectRepo: { findById: async () => Result.ok(project), list: async () => Result.ok([project]) },
    sprintRepo: { list: async () => Result.ok([]) },
    taskRepo: { findBySprintId: async () => Result.ok([]) },
    settingsRepo: { load: async () => Result.ok(DEFAULT_SETTINGS) },
    eventBus: createInMemoryEventBus(),
  } as unknown as AppDeps;
  const queue = createPromptQueue();
  const { result, routeIds } = renderView(<WithGlobalKeys />, {
    deps,
    initial: { id: 'project-detail', props: { projectId: project.id } },
    queue,
  });
  await waitForViewReady(result, (f) => f.includes('second-repo'));
  // displayName, three rows for the first repo, then the second repo's name.
  for (let i = 0; i < 4; i++) {
    result.stdin.write(DOWN);
    await tick(20);
  }
  return { press: result.stdin.write, frame: () => result.lastFrame() ?? '', routeIds, queue };
};

describe('ProjectDetailView detect flows', () => {
  it.each([
    ['t', 'detect-skills'],
    ['c', 'detect-scripts'],
  ])('%s asks first, then launches %s for the focused repository', async (key, flowId) => {
    const v = await mountOnSecondRepo();
    v.press(key);
    await waitForPredicate(() => v.queue.head !== undefined);
    expect(v.queue.head?.kind).toBe('choice');
    expect(v.queue.head?.message).toContain('second-repo');
    expect(launchFlow).not.toHaveBeenCalled();
    expect(new Set(v.routeIds())).toEqual(new Set(['project-detail']));

    v.queue.resolveHead('start');
    await waitForPredicate(() => v.frame().includes('stubbed launch'));
    expect(launchFlow).toHaveBeenCalledTimes(1);
    expect(vi.mocked(launchFlow).mock.calls[0]?.[1]).toBe(flowId);
    expect(vi.mocked(launchFlow).mock.calls[0]?.[3]).toMatchObject({ repositoryId: SECOND });
  });

  it('launches nothing when the question is cancelled', async () => {
    const v = await mountOnSecondRepo();
    v.press('t');
    await waitForPredicate(() => v.queue.head !== undefined);
    v.queue.resolveHead('cancel');
    await tick(60);
    expect(v.queue.head).toBeUndefined();
    expect(launchFlow).not.toHaveBeenCalled();
  });

  it('asks once when the key is pressed twice', async () => {
    const v = await mountOnSecondRepo();
    v.press('t');
    v.press('t');
    await waitForPredicate(() => v.queue.head !== undefined);
    v.queue.resolveHead('cancel');
    await tick(60);
    expect(v.queue.head).toBeUndefined();
  });
});
