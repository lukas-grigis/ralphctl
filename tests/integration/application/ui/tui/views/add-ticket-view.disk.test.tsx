/**
 * Disk-round-trip tests for the add-ticket wizard. Uses a real `wire()` pointed at a tmp
 * `RALPHCTL_HOME` so a successful submission is verified by reading the actual `sprint.json`
 * the repository writes — not by checking that a mock `save()` was called.
 *
 * Why a parallel test file instead of replacing the existing mock-based ones: the existing
 * tests cover UI-state assertions (frame contents, wizard step progression) and are cheap.
 * These tests cover the persistence contract — schema version, field shape, tickets array
 * structure. Different concern, different file, different failure mode.
 *
 * What a regression here catches:
 *  - Sprint schema change without migration → `sprint.json` parse fails on read
 *  - Ticket schema change → ticket field missing or in wrong shape
 *  - SprintRepository#save side-effect on the wrong file → sprint.json absent / wrong dir
 *  - schemaVersion field accidentally stripped → next load fails
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Result } from '@src/domain/result.ts';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import type { IssueFetcher } from '@src/business/scm/issue-fetcher.ts';
import type { IssuePusher, IssueTrackerOrigin } from '@src/business/scm/issue-pusher.ts';
import { AddTicketView } from '@src/application/ui/tui/views/add-ticket-view.tsx';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import { currentMachine, currentProcessIdentity } from '@src/integration/io/process-liveness.ts';
import { makeDraftSprint, makeProject } from '@tests/fixtures/domain.ts';
import { ENTER } from '@tests/integration/application/ui/tui/_keys.ts';
import { waitFor } from '@tests/integration/application/ui/tui/_wait.ts';
import { renderView } from '@tests/integration/application/ui/tui/_harness.tsx';
import { createRealFsApp, type RealFsApp } from '@tests/helpers/real-fs-app.ts';
import { readSprintDir } from '@tests/helpers/sprint-dir-snapshot.ts';

/** A real save: lock, read, atomic write, unlock. Bounded by the test timeout, not by the frame waits' default. */
const SAVE_TIMEOUT_MS = 12_000;

interface PersistedSprint {
  readonly schemaVersion: number;
  readonly id: string;
  readonly status: string;
  readonly tickets: ReadonlyArray<{
    readonly title: string;
    readonly status: string;
    readonly description?: string;
    readonly link?: string;
  }>;
}

describe('AddTicketView — disk round-trip', () => {
  let app: RealFsApp;

  // The first lock a process takes runs `ps` and a machine-id probe to sign it, once. On a loaded machine that
  // alone can outlast a wait, so take it here where nothing is being timed.
  beforeAll(async () => {
    await Promise.all([currentProcessIdentity(), currentMachine()]);
  }, 60_000);

  beforeEach(async () => {
    app = await createRealFsApp();
  });

  afterEach(async () => {
    await app.cleanup();
  });

  it('appends a manually-entered ticket to sprint.json on disk', async () => {
    const sprint = makeDraftSprint();
    const initialSave = await app.deps.sprintRepo.save(sprint);
    expect(initialSave.ok).toBe(true);

    // Confirm the precondition: sprint.json exists with zero tickets.
    const before = await readSprintDir(await app.resolveSprintDir(sprint.id));
    expect(before.tree).toContain('sprint.json');
    const beforeSprint = before.json<PersistedSprint>('sprint.json');
    expect(beforeSprint.schemaVersion).toBe(1);
    expect(beforeSprint.tickets).toHaveLength(0);

    const result = mount(sprint.id);
    await fillManualTicket(result, 'Wire-up caching layer', 'Adds a per-request cache to the resolver pipeline');
    result.stdin.write(ENTER);
    await waitForSaved(result);

    // Full assertions on what landed on disk.
    const persisted = await readPersisted(sprint.id);
    expect(persisted.schemaVersion).toBe(1);
    expect(persisted.id).toBe(String(sprint.id));
    expect(persisted.status).toBe('draft');
    expect(persisted.tickets).toHaveLength(1);
    const ticket = persisted.tickets[0]!;
    expect(ticket.title).toBe('Wire-up caching layer');
    expect(ticket.description).toBe('Adds a per-request cache to the resolver pipeline');
    expect(ticket.status).toBe('pending');
  });

  it('a second invocation appends — does not overwrite the existing tickets array', async () => {
    const sprint = makeDraftSprint();
    await app.deps.sprintRepo.save(sprint);

    for (const [title, description] of [
      ['Ticket one', 'first description'],
      ['Ticket two', 'second description'],
    ] as const) {
      const result = mount(sprint.id);
      await fillManualTicket(result, title, description);
      result.stdin.write(ENTER);
      await waitForSaved(result);
      result.unmount();
    }

    const persisted = await readPersisted(sprint.id);
    expect(persisted.tickets.map((t) => t.title)).toEqual(['Ticket one', 'Ticket two']);
    expect(persisted.tickets.map((t) => t.description)).toEqual(['first description', 'second description']);
  });

  it('a ticket without a description is saved without the field', async () => {
    const sprint = makeDraftSprint();
    await app.deps.sprintRepo.save(sprint);

    const result = mount(sprint.id);
    await fillManualTicket(result, 'Some title');
    result.stdin.write(ENTER);
    await waitForSaved(result);

    const [ticket] = (await readPersisted(sprint.id)).tickets;
    expect(ticket?.title).toBe('Some title');
    expect(ticket).not.toHaveProperty('description');
  });

  it('create prompt default No saves locally and does not call IssuePusher.create', async () => {
    const { sprint, deps, createCalls } = await seedWithOrigin();
    const result = mount(sprint.id, deps);

    await fillManualTicket(result, 'Local only', 'stays on disk');
    result.stdin.write(ENTER);
    await waitForTrackerQuestion(result);
    result.stdin.write(ENTER);

    await waitForSaved(result);

    const persisted = await readPersisted(sprint.id);
    expect(persisted.tickets[0]?.title).toBe('Local only');
    expect(persisted.tickets[0]?.link).toBeUndefined();
    expect(createCalls).toEqual([]);
  });

  it('create prompt Yes stores the IssuePusher.create URL as the ticket link', async () => {
    const { sprint, deps, createCalls } = await seedWithOrigin();
    const result = mount(sprint.id, deps);

    await fillManualTicket(result, 'Ship it', 'open a tracker issue');
    result.stdin.write(ENTER);
    await waitForTrackerQuestion(result);
    result.stdin.write('y');

    await waitForSaved(result);
    expect((await readPersisted(sprint.id)).tickets[0]?.link).toBe('https://github.com/x/y/issues/7');
    expect(createCalls).toEqual([{ title: 'Ship it', body: 'open a tracker issue' }]);
  });

  it('skips the create prompt when origin does not resolve', async () => {
    const { sprint, deps, createCalls } = await seedWithOrigin({
      origin: Result.ok(null),
    });
    const result = mount(sprint.id, deps);

    await fillManualTicket(result, 'No origin', 'skip the prompt');
    result.stdin.write(ENTER);

    await waitForSaved(result);

    expect(result.lastFrame()).not.toContain('Create a tracker issue?');
    expect(createCalls).toEqual([]);
    expect((await readPersisted(sprint.id)).tickets[0]?.link).toBeUndefined();
  });

  it('skips the create prompt when the ticket already has a link', async () => {
    const issueUrl = 'https://github.com/acme/repo/issues/42';
    const { sprint, deps, createCalls } = await seedWithOrigin({
      issueFetcher: async () =>
        Result.ok({
          url: issueUrl,
          title: 'Already linked',
          body: 'came from the tracker',
          state: 'open',
          comments: [],
        }),
    });
    const result = mount(sprint.id, deps);

    await waitFor(() => expect(result.lastFrame()).toContain('or paste an issue link'));
    result.stdin.write(issueUrl);
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('Already linked'));
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('came from the tracker'));
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('Add this ticket?'));
    result.stdin.write(ENTER);

    await waitForSaved(result);

    expect(result.lastFrame()).not.toContain('Create a tracker issue?');
    expect(createCalls).toEqual([]);
    expect((await readPersisted(sprint.id)).tickets[0]?.link).toBe(issueUrl);
  });

  it('create failure leaves the local ticket in place and says it was saved', async () => {
    const { sprint, deps, createCalls } = await seedWithOrigin({
      create: Result.error(new StorageError({ subCode: 'io', message: 'gh is down' })),
    });
    const result = mount(sprint.id, deps);

    await fillManualTicket(result, 'Keep locally', 'tracker is down');
    result.stdin.write(ENTER);
    await waitForTrackerQuestion(result);
    result.stdin.write('y');

    await waitFor(() => expect(result.lastFrame()).toMatch(/saved locally/i), { timeout: SAVE_TIMEOUT_MS });
    const frame = result.lastFrame() ?? '';
    expect(frame).toContain('gh is down');
    expect(frame).toMatch(/ticket publish/i);

    const persisted = await readPersisted(sprint.id);
    expect(persisted.tickets).toHaveLength(1);
    expect(persisted.tickets[0]?.title).toBe('Keep locally');
    expect(persisted.tickets[0]?.link).toBeUndefined();
    expect(createCalls).toEqual([{ title: 'Keep locally', body: 'tracker is down' }]);
  });

  const ORIGIN: IssueTrackerOrigin = {
    provider: 'github',
    hostname: 'github.com',
    owner: 'x',
    repo: 'y',
  };

  const mount = (sprintId: SprintId, deps: AppDeps = app.deps) =>
    renderView(<AddTicketView />, { deps, initial: { id: 'add-ticket', props: { sprintId } } }).result;

  const readPersisted = async (sprintId: SprintId): Promise<PersistedSprint> =>
    (await readSprintDir(await app.resolveSprintDir(sprintId))).json<PersistedSprint>('sprint.json');

  /**
   * The wizard offers the next ticket only once the save has returned (lock released, file in place),
   * so wait for that and then read the disk once. Polling the file instead competes with the save for IO.
   */
  const waitForSaved = (result: { lastFrame: () => string | undefined }): Promise<void> =>
    waitFor(() => expect(result.lastFrame()).toContain('Add another ticket?'), { timeout: SAVE_TIMEOUT_MS });

  /** The question follows a read of the sprint and the project from disk. */
  const waitForTrackerQuestion = (result: { lastFrame: () => string | undefined }): Promise<void> =>
    waitFor(() => expect(result.lastFrame()).toContain('Create a tracker issue?'), { timeout: SAVE_TIMEOUT_MS });

  /** Walk start → description → confirm; without `description` that field is left empty. */
  const fillManualTicket = async (
    result: { stdin: { write: (s: string) => void }; lastFrame: () => string | undefined },
    title: string,
    description?: string
  ): Promise<void> => {
    await waitFor(() => expect(result.lastFrame()).toContain('or paste an issue link'));
    // Wait for each echo before ENTER — a key written during a useInput re-subscribe can be lost.
    result.stdin.write(title);
    await waitFor(() => expect(result.lastFrame()).toContain(title));
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('Description (optional)'));
    if (description !== undefined) {
      result.stdin.write(description);
      await waitFor(() => expect(result.lastFrame()).toContain(description));
    }
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('Add this ticket?'));
  };

  const seedWithOrigin = async (opts?: {
    readonly origin?: Result<IssueTrackerOrigin | null, StorageError>;
    readonly create?: Result<{ url: string }, StorageError>;
    readonly issueFetcher?: IssueFetcher;
  }): Promise<{
    readonly sprint: ReturnType<typeof makeDraftSprint>;
    readonly deps: AppDeps;
    readonly createCalls: Array<{ title: string; body: string }>;
  }> => {
    const sprint = makeDraftSprint();
    const project = makeProject({ id: sprint.projectId });
    expect((await app.deps.projectRepo.save(project)).ok).toBe(true);
    expect((await app.deps.sprintRepo.save(sprint)).ok).toBe(true);

    const createCalls: Array<{ title: string; body: string }> = [];
    const pusher: IssuePusher = {
      async resolveOrigin() {
        return opts?.origin ?? Result.ok(ORIGIN);
      },
      async create(args) {
        createCalls.push({ title: args.title, body: args.body });
        return opts?.create ?? Result.ok({ url: 'https://github.com/x/y/issues/7' });
      },
      async listComments() {
        return Result.ok([]);
      },
      async comment() {
        return Result.ok(undefined);
      },
    };

    return {
      sprint,
      createCalls,
      deps: {
        ...app.deps,
        issuePusher: pusher,
        ...(opts?.issueFetcher !== undefined ? { issueFetcher: opts.issueFetcher } : {}),
      },
    };
  };
});
