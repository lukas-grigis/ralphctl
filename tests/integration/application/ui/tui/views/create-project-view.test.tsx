/**
 * End-to-end test for the create-project wizard. Steps through every prompt and asserts
 * projectRepo.save is called with an aggregate that matches the typed inputs. Verifies the
 * integration between TextPrompt buffer + per-step key + the wizard's submit pipeline that
 * earlier sessions accidentally regressed (closure-vs-state buffer reads, leaking hotkeys,
 * buffer-bleed between steps).
 */

import React, { useEffect, useState } from 'react';
import { Text } from 'ink';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { Result } from '@src/domain/result.ts';
import { CreateProjectView } from '@src/application/ui/tui/views/create-project-view.tsx';
import { useRouter } from '@src/application/ui/tui/runtime/router.tsx';
import { useOverlayState } from '@src/application/ui/tui/runtime/ui-state-context.tsx';
import { useGlobalKeys } from '@src/application/ui/tui/runtime/use-global-keys.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import type { Project } from '@src/domain/entity/project.ts';
import type { ProjectRepository } from '@src/domain/repository/project/project-repository.ts';
import { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { makeProject, makeRepository } from '@tests/fixtures/domain.ts';
import { noopLogger } from '@tests/fixtures/noop-logger.ts';
import { createRealFsApp } from '@tests/helpers/real-fs-app.ts';
import { CTRL_U, DOWN, ENTER, ESC, tick } from '@tests/integration/application/ui/tui/_keys.ts';
import { waitFor, waitForPredicate } from '@tests/integration/application/ui/tui/_wait.ts';
import { renderView, waitForViewReady, type HarnessApi } from '@tests/integration/application/ui/tui/_harness.tsx';

// A long path wraps onto an indented continuation line and the caret row drops the character at the
// wrap, so a whole-path match can never hold: head and tail (one write lands atomically) prove the echo.
const echoes = (frame: string, path: string): boolean => {
  const squash = (text: string): string => text.replace(/\s+/g, '');
  const flat = squash(frame);
  const want = squash(path);
  return flat.includes(want.slice(0, 24)) && flat.includes(want.slice(-8));
};

// Takes the details route: types `name`, accepts the default slug, skips the description, enters `repoPath`, accepts the
// default repo name and confirms. Each key waits for the next step to render, so the caller only
// has to wait for the outcome of the final confirm.
const walkWizard = async (result: HarnessApi['result'], name: string, repoPath: string): Promise<void> => {
  const frame = (): string => result.lastFrame() ?? '';
  const advanceTo = async (key: string, next: string): Promise<void> => {
    result.stdin.write(key);
    await waitFor(() => expect(frame()).toContain(next));
  };

  // The suite runs inside this repository, so the view opens on the one-key offer.
  await waitForViewReady(result, (f) => f.includes('Work on this repository?'));
  result.stdin.write(DOWN);
  result.stdin.write(DOWN);
  await waitFor(() => expect(frame()).toContain('▸ Change name and details'));
  await advanceTo(ENTER, 'Project display name');
  result.stdin.write(CTRL_U);
  result.stdin.write(name);
  await waitFor(() => expect(frame()).toContain(name));
  await advanceTo(ENTER, 'Project slug');
  await advanceTo(ENTER, 'Description');
  await advanceTo(ENTER, 'Repository directory');

  // `t` drops the picker into a text-entry overlay preseeded with the cwd; clear it and type the
  // path for determinism.
  await advanceTo('t', 'Path');
  result.stdin.write(CTRL_U);
  result.stdin.write(repoPath);
  await waitFor(() => expect(echoes(frame(), repoPath)).toBe(true));
  await advanceTo(ENTER, 'Repository name');
  await advanceTo(ENTER, 'Save this project?');
  result.stdin.write(ENTER);
};

describe('CreateProjectView — wizard e2e', () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'ralphctl-cpe2e-'));
    await fs.mkdir(join(root, 'main-repo'));
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('walks every step and saves a Project with the typed inputs', async () => {
    const save = vi.fn(async (project: Project) => {
      void project;
      return Result.ok(undefined);
    });
    const projectRepo = { save, list: async () => Result.ok([]) } as unknown as ProjectRepository;
    const deps: AppDeps = { projectRepo, logger: noopLogger } as unknown as AppDeps;

    const { result } = renderView(<CreateProjectView />, { deps, initial: { id: 'create-project' } });
    await walkWizard(result, 'Mainline', join(root, 'main-repo'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));

    const saved = save.mock.calls[0]?.[0];
    expect(saved).toBeDefined();
    expect(saved?.displayName).toBe('Mainline');
    expect(saved?.slug).toBe('mainline');
    expect(saved?.repositories).toHaveLength(1);
    expect(saved?.repositories[0]?.name).toBe('main-repo');
    expect(String(saved?.repositories[0]?.path)).toContain('main-repo');
  });

  it('rejects a slug already held by a stored project and writes nothing', async () => {
    const app = await createRealFsApp();
    try {
      const seeded = await app.deps.projectRepo.save(makeProject({ slug: 'mainline', displayName: 'Mainline' }));
      expect(seeded.ok).toBe(true);

      const { result } = renderView(<CreateProjectView />, { deps: app.deps, initial: { id: 'create-project' } });
      await walkWizard(result, 'Mainline', join(root, 'main-repo'));
      await waitFor(() => expect(result.lastFrame()).toContain("slug 'mainline' is already used by another project"));

      expect(await fs.readdir(app.projectsDir)).toHaveLength(1);

      result.unmount();
    } finally {
      await app.cleanup();
    }
  });
});

describe('CreateProjectView — one-key setup', () => {
  const mount = (projects: readonly Project[]) => {
    const save = vi.fn<ProjectRepository['save']>(async () => Result.ok(undefined));
    const projectRepo = { save, list: async () => Result.ok(projects) } as unknown as ProjectRepository;
    const deps = { projectRepo, logger: noopLogger } as unknown as AppDeps;
    return { save, ...renderView(<CreateProjectView />, { deps, initial: { id: 'create-project' } }) };
  };

  it('sets up the repository ralphctl was started in on a single ↵', async () => {
    const { result, save, routeIds } = mount([]);
    await waitForViewReady(result, (f) => f.includes('Work on this repository?'));
    result.stdin.write(ENTER);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const saved = save.mock.calls[0]?.[0];
    expect(saved?.displayName).toBe(basename(process.cwd()));
    expect(String(saved?.repositories[0]?.path)).toBe(process.cwd());
    await waitFor(() => expect(routeIds().at(-1)).toBe('home'));
  });

  it('asks for a folder when a project already holds this repository', async () => {
    const path = AbsolutePath.parse(process.cwd());
    if (!path.ok) throw path.error;
    const { result } = mount([makeProject({ repositories: [makeRepository({ path: path.value })] })]);
    await waitForViewReady(result, (f) => f.includes('Which repository do you want to work on?'));
  });

  it('esc leaves for Home even as the first screen of a session', async () => {
    const { result, routeIds } = mount([]);
    await waitForViewReady(result, (f) => f.includes('Work on this repository?'));
    result.stdin.write(ESC);
    await waitFor(() => expect(routeIds().at(-1)).toBe('home'));
  });
});

describe('CreateProjectView — going back keeps what you typed', () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'ralphctl-cpback-'));
    await fs.mkdir(join(root, 'plain-folder'));
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  const openDetails = async () => {
    const save = vi.fn<ProjectRepository['save']>(async () => Result.ok(undefined));
    const projectRepo = { save, list: async () => Result.ok([]) } as unknown as ProjectRepository;
    const deps = { projectRepo, logger: noopLogger } as unknown as AppDeps;
    const { result } = renderView(<CreateProjectView />, { deps, initial: { id: 'create-project' } });
    const frame = (): string => result.lastFrame() ?? '';
    const press = async (key: string, next: string): Promise<void> => {
      result.stdin.write(key);
      await waitFor(() => expect(frame()).toContain(next));
    };
    const type = async (text: string): Promise<void> => {
      result.stdin.write(CTRL_U);
      result.stdin.write(text);
      await waitFor(() => expect(frame()).toContain(text));
    };
    await waitForViewReady(result, (f) => f.includes('Work on this repository?'));
    result.stdin.write(DOWN);
    await press(DOWN, '▸ Change name and details');
    await press(ENTER, 'Project display name');
    return { result, save, frame, press, type };
  };

  it('keeps the slug and the unsubmitted description across esc, and says esc goes back', async () => {
    const { save, frame, press, type, result } = await openDetails();
    expect(frame()).toContain('esc back');
    await press(ENTER, 'Project slug');
    await type('my-slug');
    await press(ENTER, 'Description');
    await type('Payments API');
    await press(ESC, 'Project slug');
    expect(frame()).toContain('my-slug');
    expect(frame()).toContain('esc back');
    await press(ENTER, 'Payments API');
    await press(ENTER, 'Repository directory');
    expect(frame()).toContain('esc back');
    await press(ENTER, 'Repository name');
    await type('api');
    await press(ESC, 'Repository directory');
    await press(ENTER, 'Repository name');
    expect(frame()).toContain('api');
    await press(ENTER, 'Save this project?');
    expect(frame()).toContain('esc back');
    result.stdin.write(ENTER);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const saved = save.mock.calls[0]?.[0];
    expect(saved?.slug).toBe('my-slug');
    expect(saved?.description).toBe('Payments API');
    expect(saved?.repositories[0]?.name).toBe('api');
  });

  it('keeps a typed name through the offer, and derives the slug from the latest name', async () => {
    const { frame, press, type, result } = await openDetails();
    await type('Billing');
    await press(ESC, 'Work on this repository?');
    result.stdin.write(DOWN);
    await press(DOWN, '▸ Change name and details');
    await press(ENTER, 'Project display name');
    expect(frame()).toContain('Billing');
    await press(ENTER, 'billing');
    await press(ESC, 'Project display name');
    await type('Invoices');
    await press(ENTER, 'invoices');
  });

  it('warns when the folder you change to has no git, on the confirm step and back on the offer', async () => {
    const { frame, press, result } = await openDetails();
    const plain = join(root, 'plain-folder');
    await press(ENTER, 'Project slug');
    await press(ENTER, 'Description');
    await press(ENTER, 'Repository directory');
    await press('t', 'Path');
    result.stdin.write(CTRL_U);
    result.stdin.write(plain);
    await waitFor(() => expect(echoes(frame(), plain)).toBe(true));
    await press(ENTER, 'Repository name');
    await press(ENTER, 'Save this project?');
    expect(frame()).toContain('Not a git repository yet');
    await press(ESC, 'Repository name');
    await press(ESC, 'Repository directory');
    await press(ESC, 'Description');
    await press(ESC, 'Project slug');
    await press(ESC, 'Project display name');
    await press(ESC, 'Yes, set up plain-folder');
    expect(frame()).toContain('Not a git repository yet');
  });
});

// Mounts the wizard the way App does: pushed over home, under the real global key handler.
const PushedCreateProject = (): React.JSX.Element => {
  const router = useRouter();
  const ui = useOverlayState();
  useGlobalKeys({ disabled: ui.promptActive });
  const [pushed, setPushed] = useState(false);
  useEffect(() => {
    router.push({ id: 'create-project' });
    setPushed(true);
    // Push exactly once on mount.
  }, []);
  return pushed ? <CreateProjectView /> : <Text>mounting</Text>;
};

describe('CreateProjectView — failure steps always have an exit', () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'ralphctl-cpexit-'));
    await fs.mkdir(join(root, 'main-repo'));
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('esc on a taken slug returns to the slug step with the rest of the input kept', async () => {
    const app = await createRealFsApp();
    try {
      const seeded = await app.deps.projectRepo.save(makeProject({ slug: 'mainline', displayName: 'Mainline' }));
      expect(seeded.ok).toBe(true);

      const { result, routeIds } = renderView(<PushedCreateProject />, { deps: app.deps, initial: { id: 'home' } });
      await walkWizard(result, 'Mainline', join(root, 'main-repo'));
      await waitFor(() => expect(result.lastFrame()).toContain('already used by another project'));

      result.stdin.write(ESC);
      await waitFor(() => expect(result.lastFrame()).toContain('Project slug'));
      expect(result.lastFrame()).not.toContain('already used');
      expect(routeIds().at(-1)).toBe('create-project');

      result.stdin.write(CTRL_U);
      await tick(40);
      result.stdin.write('mainline-two');
      await tick(60);
      result.stdin.write(ENTER);
      await waitFor(() => expect(result.lastFrame()).toContain('Description'));
      result.stdin.write(ENTER);
      // The picker reopens on the repo picked before — `t` + enter takes it as-is.
      await waitFor(() => expect(result.lastFrame()).toContain('Repository directory'));
      result.stdin.write('t');
      await tick(80);
      result.stdin.write(ENTER);
      await waitFor(() => expect(result.lastFrame()).toContain('Repository name'));
      result.stdin.write(ENTER);
      await waitFor(() => expect(result.lastFrame()).toContain('Save this project?'));
      expect(result.lastFrame()).toContain('main-repo');
      result.stdin.write(ENTER);

      // Poll the repo, not the directory: readdir also counts the atomic write's temp file.
      let created: Project | undefined;
      await waitFor(async () => {
        const listed = await app.deps.projectRepo.list();
        created = listed.ok ? listed.value.find((p) => p.slug === 'mainline-two') : undefined;
        expect(created).toBeDefined();
      });
      expect(created?.displayName).toBe('Mainline');
      expect(String(created?.repositories[0]?.path)).toContain('main-repo');
    } finally {
      await app.cleanup();
    }
  });

  it('esc after a failed save returns to the confirm step so a retry needs no retyping', async () => {
    const save = vi.fn(async () => Result.error(new StorageError({ subCode: 'io', message: 'disk full' })));
    const projectRepo = { save, list: async () => Result.ok([]) } as unknown as ProjectRepository;
    const deps: AppDeps = { projectRepo, logger: noopLogger } as unknown as AppDeps;

    const { result, routeIds } = renderView(<PushedCreateProject />, { deps, initial: { id: 'home' } });
    await walkWizard(result, 'Mainline', join(root, 'main-repo'));
    await waitFor(() => expect(result.lastFrame()).toContain('disk full'));

    result.stdin.write(ESC);
    await waitFor(() => expect(result.lastFrame()).toContain('Save this project?'));
    expect(result.lastFrame()).toContain('Mainline');
    expect(routeIds().at(-1)).toBe('create-project');

    result.stdin.write(ENTER);
    await waitForPredicate(() => save.mock.calls.length === 2);
  });
});
