/**
 * Sprint detail's `p`: put one ticket on the issue tracker. Split in two so nothing is written
 * before the operator has seen the target: {@link planPublish} only reads and says what would
 * happen where, {@link runPublish} performs the write.
 */

import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import { createTicketPublishFlow } from '@src/application/flows/publish-ticket/flow.ts';
import type { PublishTicketToTrackerOutcome } from '@src/business/ticket/publish-to-tracker.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import type { Ticket } from '@src/domain/entity/ticket.ts';
import { glyphs } from '@src/application/ui/tui/theme/tokens.ts';

export type PublishPlan =
  | {
      readonly kind: 'create';
      readonly ticket: Ticket;
      readonly tracker: 'GitHub' | 'GitLab';
      /** `owner/repo` the issue would land in. */
      readonly target: string;
    }
  | { readonly kind: 'comment'; readonly ticket: Ticket; readonly target: string };

export type PublishPlanResult =
  { readonly ok: true; readonly plan: PublishPlan } | { readonly ok: false; readonly feedback: string };

type PublishDeps = Pick<AppDeps, 'sprintRepo' | 'projectRepo' | 'issuePusher'>;

const refuse = (feedback: string): PublishPlanResult => ({ ok: false, feedback });

const nothingToPost = (ticket: Ticket): string =>
  `${glyphs.infoGlyph} nothing to post for "${ticket.title}" yet: approve its requirements with Refine first`;

export const planPublish = async (deps: PublishDeps, sprint: Sprint, ticket: Ticket): Promise<PublishPlanResult> => {
  if (deps.issuePusher === undefined) return refuse(`${glyphs.cross} issue tracker is unavailable`);
  if (ticket.link !== undefined) {
    return ticket.status === 'approved'
      ? { ok: true, plan: { kind: 'comment', ticket, target: String(ticket.link) } }
      : refuse(nothingToPost(ticket));
  }
  const project = await deps.projectRepo.findById(sprint.projectId);
  if (!project.ok) return refuse(`${glyphs.cross} ${project.error.message}`);
  // The publish flow writes against the first repository, so the question has to name that one.
  const cwd = project.value.repositories[0]?.path;
  if (cwd === undefined) return refuse(`${glyphs.cross} this project has no repositories; add one first`);
  const origin = await deps.issuePusher.resolveOrigin(cwd);
  if (!origin.ok) return refuse(`${glyphs.cross} ${origin.error.message}`);
  if (origin.value === null) return refuse(`${glyphs.cross} no GitHub or GitLab origin at ${String(cwd)}`);
  const { provider, owner, repo } = origin.value;
  const tracker = provider === 'github' ? 'GitHub' : 'GitLab';
  return { ok: true, plan: { kind: 'create', ticket, tracker, target: `${owner}/${repo}` } };
};

const outcomeText = (outcome: PublishTicketToTrackerOutcome, ticket: Ticket): string => {
  switch (outcome) {
    case 'created':
      return `${glyphs.check} created an issue for "${ticket.title}"`;
    case 'commented':
      return `${glyphs.check} commented on the issue for "${ticket.title}"`;
    case 'already-up-to-date':
      return `${glyphs.check} the issue for "${ticket.title}" already has these requirements`;
    case 'nothing-to-post':
      return nothingToPost(ticket);
  }
};

export const runPublish = async (
  deps: PublishDeps,
  sprintId: Sprint['id'],
  ticket: Ticket
): Promise<{ readonly ok: boolean; readonly feedback: string }> => {
  const { sprintRepo, projectRepo, issuePusher } = deps;
  if (issuePusher === undefined) return { ok: false, feedback: `${glyphs.cross} issue tracker is unavailable` };
  const flow = createTicketPublishFlow({ sprintRepo, projectRepo, issuePusher });
  const r = await flow.execute({ input: { sprintId, ticketId: ticket.id } });
  if (!r.ok) return { ok: false, feedback: `${glyphs.cross} ${r.error.error.message}` };
  return { ok: true, feedback: outcomeText(r.value.ctx.output!.outcome, ticket) };
};
