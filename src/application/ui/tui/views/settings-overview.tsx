/**
 * Settings "Overview" tab — the AI tool and model behind each step, and which tools this machine has.
 */

import React from 'react';
import { Box, Text } from 'ink';
import { Card } from '@src/application/ui/tui/components/card.tsx';
import { FieldList } from '@src/application/ui/tui/components/field-list.tsx';
import { glyphs, inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import { AI_PROVIDERS, type AiProvider, type Settings } from '@src/domain/entity/settings.ts';
import { AI_STEPS } from '@src/application/ui/tui/views/settings-presets.ts';

export interface SettingsOverviewProps {
  readonly title: string;
  readonly settings: Settings;
  /** `undefined` while the PATH probe is still running. */
  readonly installed: ReadonlySet<AiProvider> | undefined;
}

export const SettingsOverview = ({ title, settings, installed }: SettingsOverviewProps): React.JSX.Element => {
  const found = AI_PROVIDERS.filter((p) => installed?.has(p) === true);
  const missing = AI_PROVIDERS.filter((p) => installed !== undefined && !installed.has(p));
  return (
    <Card title={title} tone="primary">
      <FieldList
        fields={AI_STEPS.map((step) => {
          const { provider, model } = step.row(settings.ai);
          return {
            label: step.label,
            value: (
              <Text>
                {provider} {glyphs.bullet} {model}
                {installed !== undefined && !installed.has(provider) && (
                  <Text color={inkColors.warning}>
                    {'  '}
                    {glyphs.warningGlyph} {provider} not found
                  </Text>
                )}
              </Text>
            ),
          };
        })}
      />
      <Box flexDirection="column" marginTop={spacing.section}>
        <Text bold>AI tools on this machine</Text>
        {installed === undefined ? (
          <Text dimColor>Checking{glyphs.clipEllipsis}</Text>
        ) : (
          <FieldList
            fields={[
              { label: 'Found', value: found.length === 0 ? 'none' : found.join(', ') },
              ...(missing.length === 0 ? [] : [{ label: 'Not found', value: missing.join(', '), dim: true }]),
            ]}
          />
        )}
      </Box>
    </Card>
  );
};
