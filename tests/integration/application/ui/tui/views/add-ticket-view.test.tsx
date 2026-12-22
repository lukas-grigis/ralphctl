/**
 * End-to-end tests for the add-ticket wizard. One first field, two paths:
 *  - plain text is the title: start → description → confirm.
 *  - an issue link is fetched: start → fetch → title (filled in) → description (filled in) → confirm.
 *
 * Description is optional. Whatever the user typed survives Esc, a failed fetch and a failed save.
 */

import React, { useEffect, useState } from 'react';
import { Text } from 'ink';
import { describe, expect, it, vi } from 'vitest';
import { Result } from '@src/domain/result.ts';
import { AddTicketView } from '@src/application/ui/tui/views/add-ticket-view.tsx';
import { useRouter } from '@src/application/ui/tui/runtime/router.tsx';
import type { ProjectRepository } from '@src/domain/repository/project/project-repository.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { IssuePusher } from '@src/business/scm/issue-pusher.ts';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import type { SprintRepository } from '@src/domain/repository/sprint/sprint-repository.ts';
import type { ExternalIssue, IssueFetcher } from '@src/business/scm/issue-fetcher.ts';
import { makeDraftSprint, makeProject } from '@tests/fixtures/domain.ts';
import { CTRL_U, DOWN, ENTER, ESC } from '@tests/integration/application/ui/tui/_keys.ts';
import { waitFor, waitForPredicate } from '@tests/integration/application/ui/tui/_wait.ts';
import { renderView } from '@tests/integration/application/ui/tui/_harness.tsx';
import { withUpdate } from '@tests/fixtures/sprint-repo-update.ts';

const FIRST_FIELD = 'What do you want built? (or paste an issue link)';

describe('AddTicketView — wizard e2e', () => {
  it('plain text becomes the title: start → description → confirm appends the ticket', async () => {
    const sprint = makeDraftSprint();
    const save = vi.fn(async (s: Sprint) => {
      void s;
      return Result.ok(undefined);
    });
    const sprintRepo: SprintRepository = withUpdate({
      async findById() {
        return Result.ok(sprint);
      },
      save,
    }) as unknown as SprintRepository;
    const deps: AppDeps = { sprintRepo } as unknown as AppDeps;

    const { result } = renderView(<AddTicketView />, {
      deps,
      initial: { id: 'add-ticket', props: { sprintId: sprint.id } },
    });

    await waitFor(() => expect(result.lastFrame()).toContain(FIRST_FIELD));
    expect(result.lastFrame()).not.toContain('What we');
    result.stdin.write('Implement caching layer');
    await waitFor(() => expect(result.lastFrame()).toContain('Implement caching layer'));
    result.stdin.write(ENTER);

    await waitFor(() => expect(result.lastFrame()).toContain('Description (optional)'));
    expect(result.lastFrame()).toContain('Rough is fine');
    result.stdin.write('Adds a per-request cache');
    await waitFor(() => expect(result.lastFrame()).toContain('Adds a per-request cache'));
    result.stdin.write(ENTER);

    await waitFor(() => expect(result.lastFrame()).toContain('Add this ticket?'));
    expect(result.lastFrame()).toContain('Adds a per-request cache');
    expect(result.lastFrame()).not.toContain('Link');
    result.stdin.write(ENTER);

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const saved = save.mock.calls[0]?.[0];
    expect(saved?.tickets).toHaveLength(1);
    expect(saved?.tickets[0]?.title).toBe('Implement caching layer');
    expect(saved?.tickets[0]?.status).toBe('pending');
  });

  it('description is optional: enter on an empty one goes on to the review and saves', async () => {
    const sprint = makeDraftSprint();
    const save = vi.fn(async (s: Sprint) => {
      void s;
      return Result.ok(undefined);
    });
    const sprintRepo: SprintRepository = withUpdate({
      async findById() {
        return Result.ok(sprint);
      },
      save,
    }) as unknown as SprintRepository;
    const deps: AppDeps = { sprintRepo } as unknown as AppDeps;

    const { result } = renderView(<AddTicketView />, {
      deps,
      initial: { id: 'add-ticket', props: { sprintId: sprint.id } },
    });

    await waitFor(() => expect(result.lastFrame()).toContain(FIRST_FIELD));
    result.stdin.write('My ticket');
    await waitFor(() => expect(result.lastFrame()).toContain('My ticket'));
    result.stdin.write(ENTER);

    await waitFor(() => expect(result.lastFrame()).toContain('Description (optional)'));
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('Add this ticket?'));
    result.stdin.write(ENTER);

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const ticket = save.mock.calls[0]?.[0].tickets[0];
    expect(ticket?.title).toBe('My ticket');
    expect(ticket?.description).toBeUndefined();
  });

  it('URL prefill: enter link → fetch populates title + description → user accepts both → save', async () => {
    const sprint = makeDraftSprint();
    const save = vi.fn(async (s: Sprint) => {
      void s;
      return Result.ok(undefined);
    });
    const sprintRepo: SprintRepository = withUpdate({
      async findById() {
        return Result.ok(sprint);
      },
      save,
    }) as unknown as SprintRepository;
    const fetched: ExternalIssue = {
      url: 'https://github.com/acme/repo/issues/42',
      title: 'Caching layer is missing',
      body: 'We need a per-request cache for the resolver pipeline.',
      state: 'open',
      comments: [],
    };
    const issueFetcher: IssueFetcher = async () => Result.ok(fetched);
    const deps: AppDeps = { sprintRepo, issueFetcher } as unknown as AppDeps;

    const { result } = renderView(<AddTicketView />, {
      deps,
      initial: { id: 'add-ticket', props: { sprintId: sprint.id } },
    });

    // Step 1: paste the URL.
    await waitFor(() => expect(result.lastFrame()).toContain(FIRST_FIELD));
    result.stdin.write('https://github.com/acme/repo/issues/42');
    await waitFor(() => expect(result.lastFrame()).toContain('issues/42'));
    result.stdin.write(ENTER);

    // Step 2: title is prefilled — accept as-is.
    await waitFor(() => expect(result.lastFrame()).toContain(fetched.title));
    result.stdin.write(ENTER);

    // Step 3: description is prefilled — accept as-is.
    await waitFor(() => expect(result.lastFrame()).toContain(fetched.body));
    result.stdin.write(ENTER);

    // Step 4: confirm.
    await waitFor(() => expect(result.lastFrame()).toContain('Add this ticket?'));
    expect(result.lastFrame()).toContain(fetched.url);
    result.stdin.write(ENTER);

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const saved = save.mock.calls[0]?.[0];
    expect(saved?.tickets).toHaveLength(1);
    expect(saved?.tickets[0]?.title).toBe(fetched.title);
    expect(saved?.tickets[0]?.description).toBe(fetched.body);
    expect(saved?.tickets[0]?.link).toBe(fetched.url);
  });
});

/**
 * Mount the wizard ON TOP of a `sprints` entry so `router.pop()` is observable — a single-entry
 * stack makes pop a no-op, which would hide exactly the dead end these tests fence.
 */
const PushedAddTicket = ({ sprintId }: { readonly sprintId: SprintId }): React.JSX.Element => {
  const router = useRouter();
  const [pushed, setPushed] = useState(false);
  useEffect(() => {
    router.push({ id: 'add-ticket', props: { sprintId } });
    setPushed(true);
    // Push exactly once on mount.
  }, []);
  return pushed ? <AddTicketView /> : <Text>mounting</Text>;
};

const fillTicket = async (
  result: { stdin: { write: (s: string) => void }; lastFrame: () => string | undefined },
  title: string
): Promise<void> => {
  await waitFor(() => expect(result.lastFrame()).toContain(FIRST_FIELD));
  result.stdin.write(title);
  result.stdin.write(ENTER);
  await waitFor(() => expect(result.lastFrame()).toContain('Description'));
  result.stdin.write('some detail');
  result.stdin.write(ENTER);
  await waitFor(() => expect(result.lastFrame()).toContain('Add this ticket?'));
  result.stdin.write(ENTER);
};

/** The first `failures` saves fail with "disk full", the rest go through. */
const failingSaves = (
  sprint: Sprint,
  failures: number
): { readonly deps: AppDeps; readonly saved: () => Sprint | undefined } => {
  let attempts = 0;
  let saved: Sprint | undefined;
  const sprintRepo = withUpdate({
    findById: async () => Result.ok(sprint),
    save: async (next: Sprint) => {
      attempts += 1;
      if (attempts <= failures) return Result.error(new StorageError({ subCode: 'io', message: 'disk full' }));
      saved = next;
      return Result.ok(undefined);
    },
  }) as unknown as SprintRepository;
  return { deps: { sprintRepo } as unknown as AppDeps, saved: () => saved };
};

describe('AddTicketView — nothing typed is lost', () => {
  const mount = (over: Partial<AppDeps> = {}): ReturnType<typeof renderView> => {
    const sprint = makeDraftSprint();
    const { deps } = failingSaves(sprint, 0);
    return renderView(<PushedAddTicket sprintId={sprint.id} />, {
      deps: { ...deps, ...over },
      initial: { id: 'sprints', props: { sprintId: sprint.id } },
    });
  };
  const ISSUE_URL = 'https://github.com/acme/repo/issues/42';

  it('says what is missing when enter is pressed on an empty first field', async () => {
    const { result } = mount();
    await waitFor(() => expect(result.lastFrame()).toContain(FIRST_FIELD));
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('Type what you want built'));
  });

  it('esc keeps a half-typed description for when the user comes back', async () => {
    const { result } = mount();
    await waitFor(() => expect(result.lastFrame()).toContain(FIRST_FIELD));
    result.stdin.write('Goodbye command');
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('Description (optional)'));
    result.stdin.write('half a thought');
    result.stdin.write(ESC);
    await waitFor(() => expect(result.lastFrame()).toContain(FIRST_FIELD));
    expect(result.lastFrame()).toContain('Goodbye command');
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('half a thought'));
  });

  it('esc on the first field asks before dropping text, and leaves at once when there is none', async () => {
    const { result, routeIds } = mount();
    await waitFor(() => expect(result.lastFrame()).toContain(FIRST_FIELD));
    result.stdin.write('Goodbye command');
    await waitFor(() => expect(result.lastFrame()).toContain('Goodbye command'));
    result.stdin.write(ESC);
    await waitFor(() => expect(result.lastFrame()).toContain('Leave without adding this ticket?'));
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain(FIRST_FIELD));
    expect(result.lastFrame()).toContain('Goodbye command');
    result.stdin.write(CTRL_U);
    await waitFor(() => expect(result.lastFrame()).not.toContain('Goodbye command'));
    result.stdin.write(ESC);
    await waitForPredicate(() => routeIds().at(-1) === 'sprints');
  });

  it('a failed fetch keeps the link and lets the user write the title', async () => {
    const issueFetcher: IssueFetcher = async () =>
      Result.error(new StorageError({ subCode: 'io', message: 'gh is not signed in' }));
    const { result } = mount({ issueFetcher });
    await waitFor(() => expect(result.lastFrame()).toContain(FIRST_FIELD));
    result.stdin.write(ISSUE_URL);
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('gh is not signed in'));
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toMatch(/▸\s*Title/));
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('Title is required.'));
    result.stdin.write('Write it myself');
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('Description (optional)'));
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('Add this ticket?'));
    expect(result.lastFrame()).toContain('Write it myself');
    expect(result.lastFrame()).toContain(ISSUE_URL);
  });

  it('esc while the issue loads goes back to the link', async () => {
    const issueFetcher: IssueFetcher = () => new Promise(() => undefined);
    const { result } = mount({ issueFetcher });
    await waitFor(() => expect(result.lastFrame()).toContain(FIRST_FIELD));
    result.stdin.write(ISSUE_URL);
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('esc back'));
    result.stdin.write(ESC);
    await waitFor(() => expect(result.lastFrame()).toContain(FIRST_FIELD));
    expect(result.lastFrame()).toContain(ISSUE_URL);
  });

  it('a second enter while the repository is checked does not add the ticket twice', async () => {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const issuePusher = {
      resolveOrigin: async () => {
        await gate;
        return Result.ok(null);
      },
    } as unknown as IssuePusher;
    const sprint = makeDraftSprint();
    const save = vi.fn(async (next: Sprint) => {
      void next;
      return Result.ok(undefined);
    });
    const { result } = renderView(<AddTicketView />, {
      deps: {
        sprintRepo: withUpdate({ findById: async () => Result.ok(sprint), save }) as unknown as SprintRepository,
        projectRepo: { findById: async () => Result.ok(makeProject()) } as unknown as ProjectRepository,
        issuePusher,
      } as unknown as AppDeps,
      initial: { id: 'add-ticket', props: { sprintId: sprint.id } },
    });
    await fillTicket(result, 'Only once');
    result.stdin.write(ENTER);
    release();
    await waitFor(() => expect(result.lastFrame()).toContain('Add another ticket?'));
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe('AddTicketView — failure steps always have an exit', () => {
  const failingTrackerDeps = (sprint: Sprint): AppDeps => {
    let stored = sprint;
    const issuePusher: IssuePusher = {
      resolveOrigin: async () => Result.ok({ provider: 'github', hostname: 'github.com', owner: 'x', repo: 'y' }),
      create: async () => Result.error(new StorageError({ subCode: 'io', message: 'gh is down' })),
      listComments: async () => Result.ok([]),
      comment: async () => Result.ok(undefined),
    };
    return {
      sprintRepo: withUpdate({
        findById: async () => Result.ok(stored),
        save: async (next: Sprint) => {
          stored = next;
          return Result.ok(undefined);
        },
      }) as unknown as SprintRepository,
      projectRepo: { findById: async () => Result.ok(makeProject()) } as unknown as ProjectRepository,
      issuePusher,
    } as unknown as AppDeps;
  };

  const reachCreateFailed = async (sprint: Sprint): Promise<ReturnType<typeof renderView>> => {
    const view = renderView(<PushedAddTicket sprintId={sprint.id} />, {
      deps: failingTrackerDeps(sprint),
      initial: { id: 'sprints', props: { sprintId: sprint.id } },
    });
    await fillTicket(view.result, 'Tracker down');
    await waitFor(() => expect(view.result.lastFrame()).toContain('Create a tracker issue?'));
    view.result.stdin.write('y');
    await waitFor(() => expect(view.result.lastFrame()).toContain('gh is down'));
    return view;
  };

  it('create-failed names the retry command and esc leaves the wizard', async () => {
    const sprint = makeDraftSprint();
    const { result, routeIds } = await reachCreateFailed(sprint);
    // The command is longer than the 100-column stub — compare with wrapping collapsed.
    const frame = (result.lastFrame() ?? '').replace(/\s+/g, ' ');
    expect(frame).toMatch(/saved locally/i);
    expect(frame).toContain(`ralphctl ticket publish --sprint ${String(sprint.id)}`);
    expect(frame).toContain('Add another ticket?');
    result.stdin.write(ESC);
    await waitForPredicate(() => routeIds().at(-1) === 'sprints');
  });

  it('enter on "Add another ticket?" leaves, so the next step is one key away', async () => {
    const { result, routeIds } = await reachCreateFailed(makeDraftSprint());
    result.stdin.write(ENTER);
    await waitForPredicate(() => routeIds().at(-1) === 'sprints');
  });

  it('create-failed: yes starts a fresh ticket and counts the saved one', async () => {
    const { result } = await reachCreateFailed(makeDraftSprint());
    result.stdin.write('y');
    await waitFor(() => expect(result.lastFrame()).toContain(FIRST_FIELD));
    expect(result.lastFrame()).toContain('1 ticket added this session');
  });

  it('a failed save returns to the review with everything kept, and can be left', async () => {
    const sprint = makeDraftSprint();
    const { deps } = failingSaves(sprint, Number.POSITIVE_INFINITY);
    const { result, routeIds } = renderView(<PushedAddTicket sprintId={sprint.id} />, {
      deps,
      initial: { id: 'sprints', props: { sprintId: sprint.id } },
    });
    await fillTicket(result, 'Will not save');
    await waitFor(() => expect(result.lastFrame()).toContain('disk full'));
    const frame = result.lastFrame() ?? '';
    expect(frame).toContain('Will not save');
    expect(frame).toContain('some detail');
    expect(frame).toContain('Try again');
    result.stdin.write(DOWN);
    result.stdin.write(DOWN);
    await waitFor(() => expect(result.lastFrame()).toContain('▸ Leave without saving'));
    result.stdin.write(ENTER);
    await waitForPredicate(() => routeIds().at(-1) === 'sprints');
  });

  it('a failed save can be tried again without typing anything twice', async () => {
    const sprint = makeDraftSprint();
    const { deps, saved } = failingSaves(sprint, 1);
    const { result } = renderView(<AddTicketView />, {
      deps,
      initial: { id: 'add-ticket', props: { sprintId: sprint.id } },
    });
    await fillTicket(result, 'Second time lucky');
    await waitFor(() => expect(result.lastFrame()).toContain('disk full'));
    result.stdin.write(ENTER);
    await waitFor(() => expect(result.lastFrame()).toContain('Add another ticket?'));
    expect(saved()?.tickets.map((t) => [t.title, t.description])).toEqual([['Second time lucky', 'some detail']]);
  });
});

describe('AddTicketView — session count', () => {
  it('counts consecutive added tickets (1, then 2) on the added step', async () => {
    let stored: Sprint = makeDraftSprint();
    const deps = {
      sprintRepo: withUpdate({
        findById: async () => Result.ok(stored),
        save: async (next: Sprint) => {
          stored = next;
          return Result.ok(undefined);
        },
      }) as unknown as SprintRepository,
    } as unknown as AppDeps;
    const { result } = renderView(<AddTicketView />, {
      deps,
      initial: { id: 'add-ticket', props: { sprintId: stored.id } },
    });

    await fillTicket(result, 'First ticket');
    await waitFor(() => expect(result.lastFrame()).toContain('1 ticket added this session'));
    expect(result.lastFrame()).toContain('Add another ticket?');
    result.stdin.write('y');

    await fillTicket(result, 'Second ticket');
    await waitFor(() => expect(result.lastFrame()).toContain('2 tickets added this session'));
    expect(stored.tickets).toHaveLength(2);
  });
});
