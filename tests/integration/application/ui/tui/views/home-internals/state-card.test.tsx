/**
 * StateCard says where the sprint stands and leaves what to do to the NEXT STEP rows below it, so it names no
 * keys and prints no zero counts. Pure presentational component, rendered without the provider harness.
 */

import { describe, expect, it } from 'vitest';
import { render } from 'ink-testing-library';
import { StateCard } from '@src/application/ui/tui/views/home-internals/state-card.tsx';
import type { AppStateSnapshot } from '@src/application/ui/shared/state-snapshot.ts';
import {
  makeActiveSprint,
  makeApprovedTicket,
  makeDoneSprint,
  makeDraftSprint,
  makePendingTicket,
  makeProject,
  makeTodoTask,
} from '@tests/fixtures/domain.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import { markTaskBlocked } from '@src/domain/entity/task-lifecycle.ts';

const snapshot = (sprint: Sprint, triggers: Partial<AppStateSnapshot['triggerInputs']> = {}): AppStateSnapshot =>
  ({
    project: makeProject({ displayName: 'Demo' }),
    sprint,
    tasks: [],
    triggerInputs: {
      hasProject: true,
      currentSprintStatus: sprint.status,
      pendingTicketCount: 0,
      approvedTicketCount: 0,
      resumableTaskCount: 0,
      ...triggers,
    },
    projectCount: 1,
    sprintCount: 1,
    recentSprints: [],
  }) as AppStateSnapshot;

const frameOf = (state: AppStateSnapshot): string =>
  render(<StateCard state={state} loading={false} />).lastFrame() ?? '';

describe('StateCard — stage line', () => {
  it('moves a draft on to Plan once every ticket is approved', () => {
    const pending = { ...makeDraftSprint(), tickets: [makePendingTicket()] } as unknown as Sprint;
    expect(frameOf(snapshot(pending, { pendingTicketCount: 1 }))).toContain('◆ Refine');

    const approved = makeDraftSprint({ tickets: [makeApprovedTicket()] });
    expect(frameOf(snapshot(approved, { approvedTicketCount: 1 }))).toContain('◆ Plan');
  });
});

describe('StateCard — sprint counts', () => {
  it('names what is left to refine', () => {
    const draft = { ...makeDraftSprint({ name: 'Drafty' }), tickets: [makePendingTicket({ title: 'ask' })] };
    const frame = frameOf(snapshot(draft as unknown as Sprint, { pendingTicketCount: 1 }));
    expect(frame).toContain('1 ticket · 1 to refine');
  });

  it('counts tasks in the singular and leaves zeros out', () => {
    const frame = frameOf(snapshot(makeActiveSprint(), { resumableTaskCount: 1 }));
    expect(frame).toContain('1 task to do');
    expect(frame).not.toMatch(/\b0 (to refine|approved|tasks)/);
  });

  it('shows blocked work on a closed sprint', () => {
    const blocked = markTaskBlocked(makeTodoTask(), 'stuck', 'own');
    if (!blocked.ok) throw new Error(`fixture setup failed: ${blocked.error.message}`);
    expect(frameOf({ ...snapshot(makeDoneSprint()), tasks: [blocked.value] })).toContain('1 task blocked');
  });
});
