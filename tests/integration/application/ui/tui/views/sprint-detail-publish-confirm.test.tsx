/**
 * `p` on a ticket writes to a tracker the whole team can see, so it asks first and names the exact
 * target. Nothing is written until the answer is yes, and a write that cannot work is refused
 * without a question.
 */

import { describe, expect, it } from 'vitest';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import { SprintDetailView } from '@src/application/ui/tui/views/sprint-detail-view.tsx';
import type { IssuePusher, IssueTrackerOrigin } from '@src/business/scm/issue-pusher.ts';
import { Result } from '@src/domain/result.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import { setTicketLink, type Ticket } from '@src/domain/entity/ticket.ts';
import { ENTER, ESC, tick } from '@tests/integration/application/ui/tui/_keys.ts';
import { waitForPredicate } from '@tests/integration/application/ui/tui/_wait.ts';
import { renderView, waitForViewReady } from '@tests/integration/application/ui/tui/_harness.tsx';
import { flat, readOnlyDeps, sprintDetailEntry } from '@tests/integration/application/ui/tui/views/_sprint-detail.ts';
import { makeApprovedTicket, makeDraftSprint, makePendingTicket, makeProject } from '@tests/fixtures/domain.ts';

const ISSUE_URL = 'https://github.com/acme/shop/issues/42';

const linked = (ticket: Ticket): Ticket => {
  const r = setTicketLink(ticket, ISSUE_URL);
  if (!r.ok) throw new Error('fixture: setTicketLink failed');
  return r.value;
};

const mount = async (
  ticket: Ticket,
  origin: IssueTrackerOrigin | null = { provider: 'github', hostname: 'github.com', owner: 'acme', repo: 'shop' }
): Promise<{ readonly press: (key: string) => void; readonly frame: () => string; readonly writes: string[] }> => {
  let stored = { ...makeDraftSprint(), tickets: [ticket] } as unknown as Sprint;
  const writes: string[] = [];
  const issuePusher: IssuePusher = {
    resolveOrigin: async () => Result.ok(origin),
    create: async ({ title }) => {
      writes.push(`create ${title}`);
      return Result.ok({ url: ISSUE_URL });
    },
    listComments: async () => Result.ok([]),
    comment: async (url) => {
      writes.push(`comment ${url}`);
      return Result.ok(undefined);
    },
  };
  const deps = {
    ...readOnlyDeps(stored),
    sprintRepo: {
      findById: async () => Result.ok(stored),
      save: async (next: Sprint) => {
        stored = next;
        return Result.ok(undefined);
      },
    },
    projectRepo: { findById: async () => Result.ok(makeProject()) },
    issuePusher,
  } as unknown as AppDeps;
  const { result } = renderView(<SprintDetailView />, { deps, initial: sprintDetailEntry(stored.id) });
  await waitForViewReady(result, (f) => f.includes(ticket.title));
  return { press: result.stdin.write, frame: () => flat(result.lastFrame() ?? ''), writes };
};

describe('SprintDetailView: p asks before it writes to the tracker', () => {
  it('names the repository and the ticket, and creates the issue on yes', async () => {
    const v = await mount(makePendingTicket({ title: 'Fix the cart' }));
    expect(v.frame()).toContain('p create issue');
    v.press('p');
    await waitForPredicate(() => v.frame().includes('Create a GitHub issue in acme/shop for Fix the cart?'));
    expect(v.writes).toEqual([]);
    v.press('y');
    await waitForPredicate(() => v.frame().includes('created an issue for "Fix the cart"'));
    expect(v.writes).toEqual(['create Fix the cart']);
  });

  it.each([
    ['n', 'n'],
    ['esc', ESC],
    ['Enter, because No is the default', ENTER],
  ])('writes nothing when the answer is %s', async (_name, key) => {
    const v = await mount(makePendingTicket({ title: 'Fix the cart' }));
    v.press('p');
    await waitForPredicate(() => v.frame().includes('Create a GitHub issue'));
    v.press(key);
    await waitForPredicate(() => !v.frame().includes('Create a GitHub issue'));
    await tick(40);
    expect(v.writes).toEqual([]);
    expect(v.frame()).toContain('Fix the cart');
  });

  it('names the linked issue when it would post a comment instead', async () => {
    const v = await mount(linked(makeApprovedTicket({ title: 'Fix the cart', requirements: 'do it well' })));
    expect(v.frame()).toContain('p comment on issue');
    v.press('p');
    await waitForPredicate(() =>
      v.frame().includes(`Post the approved requirements of Fix the cart as a comment on ${ISSUE_URL}?`)
    );
    expect(v.writes).toEqual([]);
    v.press('y');
    await waitForPredicate(() => v.frame().includes('commented on the issue for "Fix the cart"'));
    expect(v.writes).toEqual([`comment ${ISSUE_URL}`]);
  });

  it('says why there is nothing to post for a linked ticket that is not refined yet', async () => {
    const v = await mount(linked(makePendingTicket({ title: 'Fix the cart' })));
    v.press('p');
    await waitForPredicate(() => v.frame().includes('nothing to post for "Fix the cart" yet'));
    expect(v.frame()).not.toContain('Post it?');
    expect(v.writes).toEqual([]);
  });

  it('reports a missing tracker straight away instead of asking', async () => {
    const v = await mount(makePendingTicket({ title: 'Fix the cart' }), null);
    v.press('p');
    await waitForPredicate(() => v.frame().includes('no GitHub or GitLab origin at'));
    expect(v.frame()).not.toContain('Create it?');
    expect(v.writes).toEqual([]);
  });
});
