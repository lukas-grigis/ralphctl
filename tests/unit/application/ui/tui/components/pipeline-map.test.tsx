/** Home resolves the stage line from the status alone; it must still read exactly like Flows and sprint detail. */

import { describe, expect, it } from 'vitest';
import { renderAtSize } from '@tests/helpers/render-at-size.tsx';
import { PipelineMap } from '@src/application/ui/tui/components/pipeline-map.tsx';
import { SprintPipeline } from '@src/application/ui/tui/components/sprint-pipeline.tsx';
import { snapshotFromLoadedSprint } from '@src/application/ui/shared/state-snapshot.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import {
  makeActiveSprint,
  makeDoneSprint,
  makeDraftSprint,
  makePendingTicket,
  makePlannedSprint,
  makeReviewSprint,
} from '@tests/fixtures/domain.ts';

const frameOf = (node: React.JSX.Element): string => {
  const r = renderAtSize(node, { columns: 80, rows: 24 });
  const frame = (r.lastFrame() ?? '').trim();
  r.unmount();
  return frame;
};

describe('PipelineMap', () => {
  it.each<Sprint>([
    { ...makeDraftSprint(), tickets: [makePendingTicket()] } as Sprint,
    makePlannedSprint(),
    makeActiveSprint(),
    makeReviewSprint(),
    makeDoneSprint(),
  ])('reads like SprintPipeline for a $status sprint', (sprint) => {
    const map = frameOf(<PipelineMap status={sprint.status} />);
    expect(map).toBe(frameOf(<SprintPipeline snapshot={snapshotFromLoadedSprint({ sprint, tasks: [] })} />));
    expect(map.match(/[A-Z]\w+/g)).toEqual(['Refine', 'Plan', 'Implement', 'Review', 'Done']);
  });

  it('starts at Refine when there is no sprint', () => {
    expect(frameOf(<PipelineMap status={undefined} />)).toContain('◆ Refine');
  });
});
