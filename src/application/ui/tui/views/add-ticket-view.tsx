/**
 * Add-ticket view — interactive wizard that funnels through the `ticket-add` use case so the
 * TUI and CLI share one append path. It opens with one field: plain text is the title, an issue
 * link is fetched and fills in title and description. Then an optional description, a review, and
 * (when the ticket has no link and the first repository origin resolves) an offer to create a
 * tracker issue, default No.
 *
 * This is the ONE canonical "add tickets to a sprint" path. A successful save lands on an `added`
 * step with a running session count and an "Add another ticket?" confirm: YES resets to a fresh
 * first field, NO pops the view. A failed save returns to the review with everything kept.
 *
 * The sprint must be in `draft` (the use case enforces this); a non-draft sprint surfaces as a
 * failed save.
 *
 * Step machine + per-step prompt views + the review scroll viewport all live under
 * `add-ticket-internals/`; this file owns the side-effects (fetcher dispatch, submit, count).
 */

import React, { useEffect, useState } from 'react';
import { Box } from 'ink';
import { ViewShell } from '@src/application/ui/tui/components/view-shell.tsx';
import { useDeps } from '@src/application/ui/tui/runtime/deps-context.tsx';
import { useRouter, useViewProps } from '@src/application/ui/tui/runtime/router.tsx';
import { useOverlayState } from '@src/application/ui/tui/runtime/ui-state-context.tsx';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import { createTicketAddFlow } from '@src/application/flows/add-ticket/flow.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import { HeaderCard } from '@src/application/ui/tui/views/add-ticket-internals/header-card.tsx';
import { runFetch, StepView } from '@src/application/ui/tui/views/add-ticket-internals/step-view.tsx';
import { START, type Step, type TicketDraft } from '@src/application/ui/tui/views/add-ticket-internals/types.ts';

interface AddTicketProps extends Readonly<Record<string, unknown>> {
  readonly sprintId: SprintId;
}

const originResolves = async (deps: AppDeps, sprintId: SprintId): Promise<boolean> => {
  const pusher = deps.issuePusher;
  if (pusher === undefined) return false;
  const sprint = await deps.sprintRepo.findById(sprintId);
  if (!sprint.ok) return false;
  const project = await deps.projectRepo?.findById(sprint.value.projectId);
  if (project === undefined || !project.ok) return false;
  const cwd = project.value.repositories[0]?.path;
  if (cwd === undefined) return false;
  const origin = await pusher.resolveOrigin(cwd);
  return origin.ok && origin.value !== null;
};

type PersistOutcome =
  | { readonly kind: 'added' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'create-failed'; readonly message: string; readonly hint: string };

/**
 * Recovery copy for a tracker failure after the local save. When the issue was created but its
 * link could not be saved, retrying would open a duplicate — the error message already names the
 * URL to link by hand, so the hint says not to re-publish instead of pointing at the retry command.
 */
const createFailedHint = (sprintId: SprintId, ticketId: string | undefined, orphaned: boolean): string => {
  if (orphaned) return 'The ticket was saved locally without the link — do not re-publish it.';
  const target = ticketId ?? '<ticket-id>';
  return `The ticket was saved locally — retry with: ralphctl ticket publish --sprint ${String(sprintId)} ${target}`;
};

const persistTicket = async (deps: AppDeps, sprintId: SprintId, draft: TicketDraft): Promise<PersistOutcome> => {
  const description = draft.description.trim();
  const link = draft.link.trim();
  // A link answers the tracker question: the ticket already has an issue.
  const createTrackerIssue = draft.createTrackerIssue === true && link.length === 0;
  const flow = createTicketAddFlow({
    sprintRepo: deps.sprintRepo,
    ...(deps.projectRepo !== undefined ? { projectRepo: deps.projectRepo } : {}),
    ...(deps.issuePusher !== undefined ? { issuePusher: deps.issuePusher } : {}),
  });
  const result = await flow.execute({
    input: {
      sprintId,
      title: draft.title.trim(),
      ...(description.length > 0 ? { description } : {}),
      ...(link.length > 0 ? { link } : {}),
      ...(createTrackerIssue ? { createTrackerIssue: true } : {}),
    },
  });
  if (!result.ok) {
    return { kind: 'error', message: result.error.error.message };
  }
  const trackerError = result.value.ctx.trackerError;
  if (trackerError !== undefined) {
    const ticketId = result.value.ctx.output?.id;
    return {
      kind: 'create-failed',
      message: trackerError.message,
      hint: createFailedHint(
        sprintId,
        ticketId !== undefined ? String(ticketId) : undefined,
        result.value.ctx.trackerIssueOrphaned === true
      ),
    };
  }
  return { kind: 'added' };
};

export const AddTicketView = (): React.JSX.Element => {
  const deps = useDeps();
  const router = useRouter();
  const ui = useOverlayState();
  const { sprintId } = useViewProps<AddTicketProps>();
  const [step, setStep] = useState<Step>(START);
  // Tickets successfully appended during this view session. Drives the success-line counter and
  // survives the `added` → fresh-`start` loop so each round shows the running total.
  const [addedCount, setAddedCount] = useState(0);

  const claimPrompt = ui.claimPrompt;
  useEffect(() => claimPrompt(), [claimPrompt]);

  const cancel = (): void => router.pop();

  // Run the fetch once we transition into the 'fetching' step; without an IssueFetcher the user
  // writes the title themselves and the link is kept.
  useEffect(() => {
    if (step.kind !== 'fetching') return;
    const fetcher = deps.issueFetcher;
    if (fetcher === undefined) {
      setStep({ kind: 'title', draft: step.draft });
      return;
    }
    let cancelled = false;
    void runFetch(fetcher, step.draft).then((next) => {
      if (cancelled) return;
      setStep(next);
    });
    return () => {
      cancelled = true;
    };
  }, [step, deps.issueFetcher]);

  const persist = async (draft: TicketDraft): Promise<void> => {
    const outcome = await persistTicket(deps, sprintId, draft);
    if (outcome.kind === 'create-failed') {
      // The ticket itself was saved — only the tracker step failed — so it counts toward the
      // session total the next `start` step shows.
      setAddedCount((prev) => prev + 1);
      setStep(outcome);
      return;
    }
    if (outcome.kind === 'added') {
      // Stay in the flow: increment the session count and land on the `added` step, which offers
      // "Add another ticket?". No side effects inside a state updater — StrictMode / re-runs would double-fire them.
      const count = addedCount + 1;
      setAddedCount(count);
      setStep({ kind: 'added', title: draft.title.trim(), count });
      return;
    }
    setStep({ kind: 'confirm', draft, problem: outcome.message });
  };

  const submit = async (draft: TicketDraft): Promise<void> => {
    // Leave the review before the origin lookup, or a second Enter meanwhile adds the ticket twice.
    setStep({ kind: 'saving' });
    const shouldAsk =
      draft.createTrackerIssue === undefined &&
      draft.link.trim().length === 0 &&
      (await originResolves(deps, sprintId));
    if (shouldAsk) {
      setStep({ kind: 'ask-create', draft });
      return;
    }
    await persist(draft);
  };

  return (
    <ViewShell title="Add ticket" subtitle="One thing you want built in this sprint.">
      <Box flexDirection="column">
        <HeaderCard step={step} addedCount={addedCount} />
        <StepView step={step} onChange={setStep} onCancel={cancel} onSubmit={submit} />
      </Box>
    </ViewShell>
  );
};
