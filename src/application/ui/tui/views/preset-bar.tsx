/**
 * Preset section body — the preset buttons grouped in five families, each with one line on what
 * the family is for. The preset in use is marked, and presets that need a missing tool are dimmed.
 * Notes from the last apply sit under the applied preset's row.
 */

import React from 'react';
import { Box, Text } from 'ink';
import { Card } from '@src/application/ui/tui/components/card.tsx';
import { glyphs, inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import { PRESET_NAMES, type PresetName } from '@src/business/settings/presets.ts';
import { PROVIDER_BINARY } from '@src/integration/system/detect-cli.ts';
import type { PresetNotices } from '@src/application/flows/settings-apply-preset/ctx.ts';
import { presetAdaptationLines } from '@src/application/ui/shared/preset-notices.ts';
import type { AiProvider, Settings } from '@src/domain/entity/settings.ts';
import { presetProviders } from '@src/application/ui/tui/views/settings-presets.ts';
import { SettingsRows, type SettingsRowSpec } from '@src/application/ui/tui/views/settings-rows.tsx';
import {
  PRESET_FAMILY,
  PRESET_FAMILY_BLURB,
  PRESET_FAMILY_LABEL,
  PRESET_LABEL,
  type PresetFamily,
} from '@src/application/ui/tui/views/settings-view-model.ts';

export interface PresetBarProps {
  readonly title: string;
  readonly valueFor: (key: string) => React.ReactNode;
  readonly anchorKey: string | undefined;
  readonly settings: Settings;
  readonly installed: ReadonlySet<AiProvider> | undefined;
  readonly active: readonly PresetName[];
  readonly notices: PresetNotices;
  readonly appliedPreset: PresetName | undefined;
}

/** Ordered families — drives the rendering order of sub-headers. */
const FAMILY_ORDER: readonly PresetFamily[] = ['standard', 'economic', 'strong-gate', 'fast', 'frontier'];

const shortName = (preset: PresetName): string => PRESET_LABEL[preset].replace('Apply: ', '');

const Notes = ({ notices }: { readonly notices: PresetNotices }): React.JSX.Element | null => {
  const adaptations = presetAdaptationLines(notices);
  if (notices.warnings.length + adaptations.length === 0) return null;
  return (
    <Box flexDirection="column" paddingX={spacing.indent}>
      {notices.warnings.map((w) => (
        <Text key={w.provider} dimColor>
          {glyphs.warningGlyph} {PROVIDER_BINARY[w.provider]} CLI not found on PATH; affects flows: {w.flows.join(', ')}
        </Text>
      ))}
      {adaptations.map((line) => (
        <Text key={line} dimColor>
          {glyphs.warningGlyph} {line}
        </Text>
      ))}
    </Box>
  );
};

export const PresetBar = ({
  title,
  valueFor,
  anchorKey,
  settings,
  installed,
  active,
  notices,
  appliedPreset,
}: PresetBarProps): React.JSX.Element => {
  const missingFor = (preset: PresetName): readonly string[] =>
    installed === undefined
      ? []
      : presetProviders(preset, settings)
          .filter((p) => !installed.has(p))
          .map((p) => PROVIDER_BINARY[p]);

  const presetValue = (preset: PresetName): React.ReactNode => {
    const missing = missingFor(preset);
    return (
      <Text dimColor={missing.length > 0}>
        {valueFor(`presets.${preset}`)}
        {active.includes(preset) && <Text color={inkColors.success}> {glyphs.check} in use</Text>}
        {missing.length > 0 && ` ${glyphs.bullet} ${missing.join(', ')} not found`}
      </Text>
    );
  };

  return (
    <Card title={title} tone="primary">
      <Text>
        In use: <Text bold>{active.length > 0 ? active.map(shortName).join(', ') : 'custom'}</Text>
        {active.length === 0 && <Text dimColor> (your settings match no preset)</Text>}
      </Text>
      {FAMILY_ORDER.map((family) => {
        const presets = PRESET_NAMES.filter((p) => PRESET_FAMILY[p] === family);
        const rows: readonly SettingsRowSpec[] = presets.map((preset, i) => ({
          key: `presets.${preset}`,
          label: PRESET_LABEL[preset],
          ...(i === 0
            ? {
                before: (
                  <Box flexDirection="column" paddingX={spacing.indent} marginTop={spacing.section}>
                    <Text bold color={inkColors.muted}>
                      {PRESET_FAMILY_LABEL[family]}
                    </Text>
                    <Text dimColor>{PRESET_FAMILY_BLURB[family]}</Text>
                  </Box>
                ),
              }
            : {}),
          ...(preset === appliedPreset ? { after: <Notes notices={notices} /> } : {}),
        }));
        const byKey = new Map<string, PresetName>(presets.map((p) => [`presets.${p}`, p] as const));
        return (
          <SettingsRows
            key={family}
            rows={rows}
            anchorKey={anchorKey}
            valueFor={(key) => presetValue(byKey.get(key)!)}
          />
        );
      })}
    </Card>
  );
};
