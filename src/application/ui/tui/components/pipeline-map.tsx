/**
 * Pipeline map — Home's stage line, resolved from the sprint status alone. Same phases and glyphs
 * as {@link StageLine} everywhere else; a surface that holds a full snapshot renders
 * `SprintPipeline`, which also tells Refine from Plan while a sprint is in draft.
 */

import React from 'react';
import type { SprintStatus } from '@src/domain/entity/sprint.ts';
import { type Stage, StageLine } from '@src/application/ui/tui/components/sprint-pipeline.tsx';

const STAGE_BY_STATUS: Readonly<Record<SprintStatus, Stage>> = {
  draft: 'Refine',
  planned: 'Implement',
  active: 'Implement',
  review: 'Review',
  done: 'Done',
};

export interface PipelineMapProps {
  readonly status: SprintStatus | undefined;
}

export const PipelineMap = ({ status }: PipelineMapProps): React.JSX.Element => (
  <StageLine stage={status === undefined ? 'Refine' : STAGE_BY_STATUS[status]} />
);
