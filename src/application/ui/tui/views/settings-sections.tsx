/**
 * Read-side render of the Settings view's section strip + active-section body. Keeps the
 * orchestrator focused on hooks, key handling, and prompt mounting; this file owns the
 * "what does the active section look like" decision tree.
 */

import React from 'react';
import { Box, Text } from 'ink';
import { Card } from '@src/application/ui/tui/components/card.tsx';
import { FieldList } from '@src/application/ui/tui/components/field-list.tsx';
import { glyphs, inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import type { PresetNotices } from '@src/application/flows/settings-apply-preset/ctx.ts';
import { PresetBar } from '@src/application/ui/tui/views/preset-bar.tsx';
import { AiRow, ImplementAiRow } from '@src/application/ui/tui/views/ai-row.tsx';
import { HarnessRow } from '@src/application/ui/tui/views/harness-row.tsx';
import type { PresetName } from '@src/business/settings/presets.ts';
import type { AiProvider, Settings } from '@src/domain/entity/settings.ts';
import { SettingsOverview } from '@src/application/ui/tui/views/settings-overview.tsx';
import { SettingsRows } from '@src/application/ui/tui/views/settings-rows.tsx';
import type { SettingsSection } from '@src/application/ui/tui/views/settings-view-model.ts';

export interface SectionStripProps {
  readonly sections: readonly SettingsSection[];
  readonly activeIdx: number;
}

export const SectionStrip = ({ sections, activeIdx }: SectionStripProps): React.JSX.Element => (
  <Box flexWrap="wrap">
    {sections.map((sec, i) => {
      const isActive = i === activeIdx;
      return (
        <Box key={sec.id} marginRight={spacing.indent}>
          <Text {...(isActive ? { color: inkColors.primary } : { dimColor: true })} bold={isActive}>
            {isActive ? `${glyphs.actionCursor} ${sec.label}` : `  ${sec.label}`}
          </Text>
        </Box>
      );
    })}
  </Box>
);

export interface StoragePaths {
  readonly appRoot: string;
  readonly dataRoot: string;
  readonly configRoot: string;
}

export interface PresetState {
  readonly active: readonly PresetName[];
  readonly applied: PresetName | undefined;
  readonly notices: PresetNotices;
}

export interface SectionBodyProps {
  readonly section: SettingsSection;
  readonly valueFor: (key: string) => React.ReactNode;
  readonly storage: StoragePaths;
  readonly presets: PresetState;
  readonly settings: Settings;
  readonly installed: ReadonlySet<AiProvider> | undefined;
  readonly anchorKey: string | undefined;
}

/** The two multi-row sections that are not per-flow AI rows. */
const OtherSection = ({ title, valueFor, anchorKey }: RowSectionProps): React.JSX.Element => (
  <Card title={title} tone="primary">
    <SettingsRows
      rows={[
        { key: 'logging.level', label: 'Log level' },
        { key: 'concurrency.maxParallelTasks', label: 'Concurrency' },
      ]}
      valueFor={valueFor}
      anchorKey={anchorKey}
    />
  </Card>
);

interface RowSectionProps {
  readonly title: string;
  readonly valueFor: (key: string) => React.ReactNode;
  readonly anchorKey: string | undefined;
}

export const SectionBody = ({
  section,
  valueFor,
  storage,
  presets,
  settings,
  installed,
  anchorKey,
}: SectionBodyProps): React.JSX.Element => {
  switch (section.id) {
    case 'overview':
      return <SettingsOverview title={section.title} settings={settings} installed={installed} />;
    case 'storage':
      return (
        <Card title={section.title} tone="rule">
          <FieldList
            fields={[
              { label: 'App root', value: <Text dimColor>{storage.appRoot}</Text> },
              { label: 'Data root', value: <Text dimColor>{storage.dataRoot}</Text> },
              { label: 'Config root', value: <Text dimColor>{storage.configRoot}</Text> },
            ]}
          />
        </Card>
      );
    case 'presets':
      return (
        <PresetBar
          title={section.title}
          valueFor={valueFor}
          anchorKey={anchorKey}
          settings={settings}
          installed={installed}
          active={presets.active}
          notices={presets.notices}
          appliedPreset={presets.applied}
        />
      );
    case 'implement':
      return <ImplementAiRow title={section.title} valueFor={valueFor} anchorKey={anchorKey} />;
    case 'harness':
      return (
        <HarnessRow
          title={section.title}
          fields={section.fields}
          valueFor={valueFor}
          anchorKey={anchorKey}
          generator={settings.ai.implement.generator.provider}
        />
      );
    case 'global':
      return (
        <Card title={section.title} tone="primary">
          <SettingsRows
            rows={[{ key: 'ai.effort', label: 'Effort (default)' }]}
            valueFor={valueFor}
            anchorKey={anchorKey}
          />
        </Card>
      );
    case 'other':
      return <OtherSection title={section.title} valueFor={valueFor} anchorKey={anchorKey} />;
    case 'refine':
    case 'plan':
    case 'readiness':
    case 'ideate':
    case 'createPr':
      return <AiRow title={section.title} sectionId={section.id} valueFor={valueFor} anchorKey={anchorKey} />;
  }
};
