import { describe, expect, it } from 'vitest';
import {
  applyIssue,
  backStep,
  EMPTY_DRAFT,
  leaveStart,
  submitStart,
  type TicketDraft,
} from '@src/application/ui/tui/views/add-ticket-internals/types.ts';

const URL_A = 'https://github.com/acme/repo/issues/1';
const URL_B = 'https://gitlab.example.com/acme/repo/-/issues/2';
const issueA = { url: URL_A, title: 'Issue A', body: 'Body A' };
const issueB = { url: URL_B, title: 'Issue B', body: 'Body B' };

const draftOf = (over: Partial<TicketDraft>): TicketDraft => ({ ...EMPTY_DRAFT, ...over });

describe('submitStart', () => {
  it.each([
    'Add a goodbye command',
    'fix: crash on start',
    'see https://x.test/1',
    `${URL_A} but smaller`,
    'ftp://x/y',
  ])('takes %j as the title, never as a link', (text) => {
    expect(submitStart(EMPTY_DRAFT, `  ${text} `)).toEqual({ kind: 'description', draft: draftOf({ title: text }) });
  });

  it.each([URL_A, URL_B])('fetches %s', (url) => {
    expect(submitStart(EMPTY_DRAFT, ` ${url} `)).toEqual({ kind: 'fetching', draft: draftOf({ link: url }) });
  });

  it('keeps edits when the user steps back to an already fetched link and on again', () => {
    const edited = { ...applyIssue(draftOf({ link: URL_A }), issueA), title: 'My wording' };
    expect(submitStart(edited, URL_A)).toEqual({ kind: 'title', draft: edited });
  });

  it('keeps the description when the title is changed', () => {
    const next = submitStart(draftOf({ title: 'Old', description: 'mine' }), 'New');
    expect(next).toEqual({ kind: 'description', draft: draftOf({ title: 'New', description: 'mine' }) });
  });

  it('drops text the old issue filled in, and only that, when the link is replaced by text', () => {
    const fetched = applyIssue(draftOf({ link: URL_A }), issueA);
    expect(submitStart(fetched, 'Plain')).toEqual({ kind: 'description', draft: draftOf({ title: 'Plain' }) });
    expect(submitStart({ ...fetched, description: 'mine' }, 'Plain')).toEqual({
      kind: 'description',
      draft: draftOf({ title: 'Plain', description: 'mine' }),
    });
  });
});

describe('applyIssue', () => {
  const swapLink = (from: TicketDraft): TicketDraft => {
    const step = submitStart(from, URL_B);
    if (step.kind !== 'fetching') throw new Error(`expected a fetch, got ${step.kind}`);
    return applyIssue(step.draft, issueB);
  };

  it('fills title and description from the issue', () => {
    expect(applyIssue(draftOf({ link: URL_A }), issueA)).toMatchObject({ title: 'Issue A', description: 'Body A' });
  });

  it("replaces the previous issue's text but not what the user wrote", () => {
    const first = applyIssue(draftOf({ link: URL_A }), issueA);
    expect(swapLink(first)).toMatchObject({ link: URL_B, title: 'Issue B', description: 'Body B' });
    expect(swapLink({ ...first, title: 'Mine', description: 'Also mine' })).toMatchObject({
      link: URL_B,
      title: 'Mine',
      description: 'Also mine',
    });
  });

  it("takes the issue's title when the user pasted a link over the title they had typed", () => {
    expect(swapLink(draftOf({ title: 'Typed', description: 'mine' }))).toMatchObject({
      title: 'Issue B',
      description: 'mine',
    });
  });
});

describe('leaving and stepping back', () => {
  it('leaves an untouched form at once, and asks when anything was typed', () => {
    expect(leaveStart(EMPTY_DRAFT, '  ')).toBeUndefined();
    expect(leaveStart(EMPTY_DRAFT, 'half a ti')).toEqual({ kind: 'discard', draft: draftOf({ title: 'half a ti' }) });
    expect(leaveStart(draftOf({ title: 'T', description: 'd' }), '')).toMatchObject({ draft: { description: 'd' } });
  });

  it('goes back from the description to the field that came before it', () => {
    expect(backStep({ kind: 'description', draft: draftOf({ title: 'T' }) })?.kind).toBe('start');
    expect(backStep({ kind: 'description', draft: draftOf({ title: 'T', link: URL_A }) })?.kind).toBe('title');
  });
});
