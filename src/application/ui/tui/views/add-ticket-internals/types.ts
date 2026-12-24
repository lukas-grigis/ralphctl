/**
 * Add-ticket wizard step machine. One {@link TicketDraft} travels through every step, so whichever
 * way the user moves (Esc, a failed fetch, a failed save) what they typed is still there.
 *
 *   start ─ plain text ───────────────────────────→ description → confirm
 *   start ─ issue link → fetching → title ────────→ description → confirm
 *                                 ↘ fetch-failed → title
 *   confirm → saving → (ask-create, when unlinked and the repo's origin resolves → saving)
 *           → added / create-failed → (YES: fresh `start`) OR (NO: pop)
 *           ↘ back to `confirm` with a `problem` when nothing could be saved
 */

import { parseHttpUrl } from '@src/domain/value/parsers/parse-http-url.ts';

export interface TicketDraft {
  readonly title: string;
  readonly description: string;
  /** Empty when the ticket has no issue link; otherwise always a valid http(s) URL. */
  readonly link: string;
  /** What the linked issue filled in, so a later link can replace that but never the user's own words. */
  readonly prefill?: { readonly title: string; readonly description: string };
  /** The user's answer to "Create a tracker issue?"; kept so a retry after a failed save doesn't ask again. */
  readonly createTrackerIssue?: boolean;
}

export const EMPTY_DRAFT: TicketDraft = { title: '', description: '', link: '' };

export type Step =
  | { readonly kind: 'start'; readonly draft: TicketDraft }
  | { readonly kind: 'discard'; readonly draft: TicketDraft }
  | { readonly kind: 'fetching'; readonly draft: TicketDraft }
  | { readonly kind: 'fetch-failed'; readonly draft: TicketDraft; readonly reason: string }
  | { readonly kind: 'title'; readonly draft: TicketDraft }
  | { readonly kind: 'description'; readonly draft: TicketDraft }
  | { readonly kind: 'confirm'; readonly draft: TicketDraft; readonly problem?: string }
  | { readonly kind: 'ask-create'; readonly draft: TicketDraft }
  | { readonly kind: 'saving' }
  | { readonly kind: 'added'; readonly title: string; readonly count: number }
  | {
      readonly kind: 'create-failed';
      readonly message: string;
      /** What happened to the local ticket and how to recover — see `persistTicket`. */
      readonly hint: string;
    };

export const START: Step = { kind: 'start', draft: EMPTY_DRAFT };

/** Whitespace rules a value out: `new URL` accepts "https://x.test/1 and fix it", which is a sentence. */
const isIssueLink = (text: string): boolean => !/\s/u.test(text) && parseHttpUrl('ticket.link', text).ok;

const isBlank = (text: string): boolean => text.trim().length === 0;

const hasContent = (draft: TicketDraft): boolean =>
  !isBlank(draft.title) || !isBlank(draft.description) || !isBlank(draft.link);

/** Without `prefill`, and without any text it put into a field the user left untouched. */
const withoutPrefill = (draft: TicketDraft): TicketDraft => {
  const { prefill, ...rest } = draft;
  if (prefill === undefined) return rest;
  return {
    ...rest,
    title: draft.title === prefill.title ? '' : draft.title,
    description: draft.description === prefill.description ? '' : draft.description,
  };
};

/** What the first field shows for a draft: the link when there is one, else the title. */
export const startText = (draft: TicketDraft): string => (draft.link.length > 0 ? draft.link : draft.title);

/** The draft with the first field's text folded in, whatever it is; used when the user leaves half-way. */
const withStartText = (draft: TicketDraft, text: string): TicketDraft => {
  const trimmed = text.trim();
  if (trimmed === startText(draft)) return draft;
  if (isIssueLink(trimmed)) {
    const kept = withoutPrefill(draft);
    // The field was showing the title, so pasting a link over it replaced that title.
    return { ...kept, link: trimmed, title: draft.link.length === 0 ? '' : kept.title };
  }
  return { ...withoutPrefill(draft), link: '', title: trimmed };
};

/** Route the first field: a link goes and gets the issue, anything else is the title. */
export const submitStart = (draft: TicketDraft, text: string): Step => {
  const next = withStartText(draft, text);
  if (next.link.length === 0) return { kind: 'description', draft: next };
  // Same link and a title already there: the user only stepped back, so keep their edits.
  if (next === draft && !isBlank(draft.title)) return { kind: 'title', draft };
  return { kind: 'fetching', draft: next };
};

/** Esc on the first field: leave at once when there is nothing to lose, else ask. */
export const leaveStart = (draft: TicketDraft, text: string): Step | undefined => {
  const next = withStartText(draft, text);
  return hasContent(next) ? { kind: 'discard', draft: next } : undefined;
};

/** Fill the fields the user has not written themselves from the fetched issue. */
export const applyIssue = (
  draft: TicketDraft,
  issue: { readonly url: string; readonly title: string; readonly body: string }
): TicketDraft => ({
  ...draft,
  link: isIssueLink(issue.url) ? issue.url : draft.link,
  title: isBlank(draft.title) ? issue.title : draft.title,
  description: isBlank(draft.description) ? issue.body : draft.description,
  prefill: { title: issue.title, description: issue.body },
});

/**
 * The step Esc returns to, or `undefined` when the step owns its own exit (`start`, `saving`, and
 * the Yes / No endings).
 */
export const backStep = (step: Step): Step | undefined => {
  switch (step.kind) {
    case 'discard':
    case 'fetching':
    case 'fetch-failed':
    case 'title':
      return { kind: 'start', draft: step.draft };
    case 'description':
      return { kind: step.draft.link.length > 0 ? 'title' : 'start', draft: step.draft };
    case 'confirm':
      return { kind: 'description', draft: step.draft };
    case 'ask-create':
      return { kind: 'confirm', draft: step.draft };
    case 'start':
    case 'saving':
    case 'added':
    case 'create-failed':
      return undefined;
  }
};
