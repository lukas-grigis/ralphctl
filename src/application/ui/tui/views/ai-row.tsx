/**
 * AI section bodies. `AiRow` renders the flat three-row card used by refine / plan / readiness
 * / ideate; `ImplementAiRow` renders the Implement-only nested parent card with generator +
 * evaluator sub-rows underneath. Both surfaces are read-only render — edits route through the
 * orchestrator's prompt-mounting machinery.
 *
 * Implement is the only flow whose runtime carries two AI sessions per task (the generator
 * that proposes a commit and the evaluator that judges it). Rendering it as a parent card with
 * indented sub-rows surfaces at-a-glance that they are two halves of the same flow rather than
 * two independent flows. Edits on either role flow through the same dotted-path keys
 * (`ai.implement.<role>.<field>`) so changing one role's provider/model/effort cannot perturb
 * the other.
 */

import React from 'react';
import { Box, Text } from 'ink';
import { Card } from '@src/application/ui/tui/components/card.tsx';
import { spacing } from '@src/application/ui/tui/theme/tokens.ts';
import { SettingsRows, type SettingsRowSpec } from '@src/application/ui/tui/views/settings-rows.tsx';
import type { SectionId } from '@src/application/ui/tui/views/settings-view-model.ts';

interface RowProps {
  readonly title: string;
  readonly valueFor: (key: string) => React.ReactNode;
  readonly anchorKey: string | undefined;
}

export interface AiRowProps extends RowProps {
  /** The per-flow section id — drives the dotted-path keys (`ai.<sectionId>.<field>`). */
  readonly sectionId: Exclude<
    SectionId,
    'implement' | 'overview' | 'presets' | 'global' | 'harness' | 'other' | 'storage'
  >;
}

const tripleRows = (prefix: string): readonly SettingsRowSpec[] => [
  { key: `${prefix}.provider`, label: 'Provider' },
  { key: `${prefix}.model`, label: 'Model' },
  { key: `${prefix}.effort`, label: 'Effort' },
];

export const AiRow = ({ title, sectionId, valueFor, anchorKey }: AiRowProps): React.JSX.Element => (
  <Card title={title} tone="primary">
    <SettingsRows rows={tripleRows(`ai.${sectionId}`)} valueFor={valueFor} anchorKey={anchorKey} />
  </Card>
);

export type ImplementAiRowProps = RowProps;

export const ImplementAiRow = ({ title, valueFor, anchorKey }: ImplementAiRowProps): React.JSX.Element => (
  <Card title={title} tone="primary">
    {(['generator', 'evaluator'] as const).map((role, idx) => {
      const [first, ...rest] = tripleRows(`ai.implement.${role}`);
      const heading = (
        <Text dimColor bold>
          {role}
        </Text>
      );
      return (
        <Box key={role} flexDirection="column" paddingLeft={spacing.indent} marginTop={idx === 0 ? 0 : spacing.section}>
          <SettingsRows rows={[{ ...first!, before: heading }, ...rest]} valueFor={valueFor} anchorKey={anchorKey} />
        </Box>
      );
    })}
  </Card>
);
