/**
 * Outcome summary card — shown when a chain settles. States the outcome in the title bar (colour,
 * glyph, verb), one plain sentence and the run's figures, then answers the two questions a settled run leaves open:
 * what to do next, and — on a failure — where to look.
 *
 * Both trailing blocks are supplied by the caller: `nextSteps` from `buildNextSteps`, `forensics`
 * from `useRunForensics` (already existence-checked, so a rendered path always resolves).
 */

import React from 'react';
import { Box, Text } from 'ink';
import { glyphs, inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import type { Field } from '@src/application/ui/tui/components/field-list.tsx';
import { FieldList } from '@src/application/ui/tui/components/field-list.tsx';
import { NextStepList } from '@src/application/ui/tui/components/next-steps.tsx';
import type { ForensicPath, NextStep } from '@src/application/ui/shared/next-steps.ts';
import type { CardTone } from '@src/application/ui/tui/components/card.tsx';

export type ResultKind = 'success' | 'attention' | 'failed' | 'aborted';

export interface ResultCardProps {
  readonly kind: ResultKind;
  readonly title: string;
  /** One plain sentence: what got done, how long it took. */
  readonly outcome?: string | undefined;
  /** The error text of a failed run. */
  readonly summary?: string | undefined;
  /** The run's figures, one per row. */
  readonly fields?: readonly Field[];
  readonly nextSteps?: readonly NextStep[];
  /** Dim aside on the `Next steps` heading, e.g. how to start the first one. */
  readonly nextStepsHint?: string | undefined;
  /** Post-mortem artifacts. Empty / omitted ⇒ the block is not rendered at all. */
  readonly forensics?: readonly ForensicPath[];
}

const RESOLVE: Readonly<
  Record<ResultKind, { readonly tone: CardTone; readonly glyph: string; readonly verb: string }>
> = {
  success: { tone: 'success', glyph: glyphs.check, verb: 'finished' },
  attention: { tone: 'warning', glyph: glyphs.warningGlyph, verb: 'finished' },
  failed: { tone: 'error', glyph: glyphs.cross, verb: 'failed' },
  aborted: { tone: 'warning', glyph: glyphs.warningGlyph, verb: 'stopped' },
};

const TONE_COLOR: Readonly<Record<CardTone, string>> = {
  rule: inkColors.rule,
  primary: inkColors.primary,
  info: inkColors.info,
  success: inkColors.success,
  warning: inkColors.warning,
  error: inkColors.error,
};

export const ResultCard = ({
  kind,
  title,
  outcome,
  summary,
  fields,
  nextSteps,
  nextStepsHint,
  forensics,
}: ResultCardProps): React.JSX.Element => {
  const meta = RESOLVE[kind];
  const color = TONE_COLOR[meta.tone];
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={color} paddingX={spacing.cardPadX} paddingY={0}>
      <Box>
        <Text color={color} bold>
          {meta.glyph} {title} {meta.verb}
        </Text>
      </Box>
      {outcome !== undefined && <Text>{outcome}</Text>}
      {summary !== undefined && summary.length > 0 && (
        <Box marginTop={spacing.section}>
          <Text>{summary}</Text>
        </Box>
      )}
      {fields !== undefined && fields.length > 0 && (
        <Box marginTop={spacing.section}>
          <FieldList fields={fields} />
        </Box>
      )}
      {nextSteps !== undefined && nextSteps.length > 0 && (
        <Box flexDirection="column" marginTop={spacing.section}>
          <Text dimColor>
            <Text bold>Next steps</Text>
            {nextStepsHint !== undefined && ` ${glyphs.bullet} ${nextStepsHint}`}
          </Text>
          <NextStepList steps={nextSteps} />
        </Box>
      )}
      {forensics !== undefined && forensics.length > 0 && (
        <Box flexDirection="column" marginTop={spacing.section}>
          <Text dimColor bold>
            Post-mortem
          </Text>
          <FieldList fields={forensics.map((f) => ({ label: f.label, value: f.path, dim: true }))} />
        </Box>
      )}
    </Box>
  );
};
