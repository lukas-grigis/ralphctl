/**
 * Single-line stage tracker — `Refine → Plan → Implement → Review → Done`. Finished stages carry
 * the done glyph, the current one the active glyph, the rest the pending glyph. Home, Flows and
 * sprint detail all print this one line, so the phase names cannot differ between them.
 *
 * Stage resolution from {@link AppStateSnapshot}:
 *
 *   - No sprint                                → no pipeline (render `null`).
 *   - sprint.status === 'draft' + pending tix  → Refine
 *   - sprint.status === 'draft', no pending    → Plan (refinement complete; ready to plan)
 *   - sprint.status === 'planned'              → Implement (plan complete; ready to run)
 *   - sprint.status === 'active'               → Implement (running)
 *   - sprint.status === 'review'               → Review
 *   - sprint.status === 'done'                 → Done
 */

import React from 'react';
import { Box, Text } from 'ink';
import { glyphs, inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import type { AppStateSnapshot } from '@src/application/ui/shared/state-snapshot.ts';

const STAGES = ['Refine', 'Plan', 'Implement', 'Review', 'Done'] as const;
export type Stage = (typeof STAGES)[number];

export const resolveSprintStage = (snapshot: AppStateSnapshot): Stage | undefined => {
  const sprint = snapshot.sprint;
  if (sprint === undefined) return undefined;
  switch (sprint.status) {
    case 'draft':
      return snapshot.triggerInputs.pendingTicketCount > 0 || sprint.tickets.length === 0 ? 'Refine' : 'Plan';
    case 'planned':
    case 'active':
      return 'Implement';
    case 'review':
      return 'Review';
    case 'done':
      return 'Done';
  }
};

const PRESENTATION = {
  past: { glyph: glyphs.phaseDone, color: inkColors.success },
  current: { glyph: glyphs.phaseActive, color: inkColors.highlight },
  ahead: { glyph: glyphs.phasePending, color: inkColors.muted },
} as const;

/** The stage line itself, for a caller that already knows the current stage. */
export const StageLine = ({ stage }: { readonly stage: Stage }): React.JSX.Element => {
  const at = STAGES.indexOf(stage);
  return (
    <Box paddingX={spacing.indent}>
      <Text>
        {STAGES.map((name, i) => {
          const { glyph, color } = PRESENTATION[i === at ? 'current' : i < at ? 'past' : 'ahead'];
          return (
            <React.Fragment key={name}>
              {i > 0 && <Text dimColor> {glyphs.arrowRight} </Text>}
              <Text color={color} bold={i === at}>
                {glyph} {name}
              </Text>
            </React.Fragment>
          );
        })}
      </Text>
    </Box>
  );
};

export interface SprintPipelineProps {
  readonly snapshot: AppStateSnapshot;
}

export const SprintPipeline = ({ snapshot }: SprintPipelineProps): React.JSX.Element | null => {
  const stage = resolveSprintStage(snapshot);
  return stage === undefined ? null : <StageLine stage={stage} />;
};
