/**
 * Harness section body — renders iteration budget knobs (maxTurns / maxAttempts /
 * rateLimitRetries / idleWatchdogMs / plateauThreshold), boolean toggles (escalateOnPlateau /
 * skipPreVerifyOnFreshSetup), and the editable escalation-map group (an add-rung action row
 * plus one row per user override), with per-field one-line hints sourced from `HARNESS_HINTS`.
 * Edits route through the orchestrator's prompt-mounting machinery.
 *
 * Below the field list the EFFECTIVE escalation ladders (user overrides merged over the built-in
 * ladder) render as dim chains, so "defaults apply" is never a mystery — customised chains carry a
 * marker. Only the generator's tool and your own overrides are listed: the block has to fit under
 * the last row, where the cursor can still reach it.
 */

import React from 'react';
import { Box, Text } from 'ink';
import { Card } from '@src/application/ui/tui/components/card.tsx';
import { SettingsRows } from '@src/application/ui/tui/views/settings-rows.tsx';
import { glyphs, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import type { AiProvider } from '@src/domain/entity/settings.ts';
import {
  type EditableField,
  effectiveEscalationChains,
  ESCALATION_ENTRY_HINT,
  HARNESS_HINTS,
} from '@src/application/ui/tui/views/settings-view-model.ts';

export interface HarnessRowProps {
  readonly title: string;
  readonly fields: readonly EditableField[];
  readonly valueFor: (key: string) => React.ReactNode;
  readonly anchorKey: string | undefined;
  readonly generator: AiProvider;
}

export const HarnessRow = ({ title, fields, valueFor, anchorKey, generator }: HarnessRowProps): React.JSX.Element => {
  // The map-entry fields ARE the persisted overrides — derive instead of threading a prop.
  const overrides = Object.fromEntries(
    fields.flatMap((f) => (f.kind === 'map-entry' ? [[f.from, f.to] as const] : []))
  );
  const chains = effectiveEscalationChains(overrides).filter(
    (chain) => chain.provider === generator || chain.provider === undefined || chain.customised
  );
  const ladder = (
    <Box flexDirection="column" marginTop={spacing.section}>
      <Text dimColor>Stronger-model ladder for {generator} (your overrides win):</Text>
      {chains.map((chain) => (
        <Text key={`${chain.provider ?? 'custom'}:${chain.models[0] ?? ''}`} dimColor>
          {'  '}
          {chain.provider ?? 'any provider'}: {chain.models.join(` ${glyphs.arrowRight} `)}
          {chain.customised ? ' (customised)' : ''}
        </Text>
      ))}
    </Box>
  );
  const rows = fields.map((f, i) => ({
    key: f.key,
    label: f.label,
    hint: f.kind === 'map-entry' ? ESCALATION_ENTRY_HINT : HARNESS_HINTS[f.key],
    ...(i === fields.length - 1 ? { after: ladder } : {}),
  }));
  return (
    <Card title={title} tone="primary">
      <SettingsRows rows={rows} valueFor={valueFor} anchorKey={anchorKey} />
    </Card>
  );
};
