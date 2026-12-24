/**
 * The Settings view's display states: help, preset confirmation, field editor, load error, loading,
 * and the section tabs with the active body.
 */

import React from 'react';
import { Box, Text } from 'ink';
import { Spinner } from '@src/application/ui/tui/components/spinner.tsx';
import { HelpOverlay } from '@src/application/ui/tui/components/help-overlay.tsx';
import { ConfirmPrompt } from '@src/application/ui/tui/prompts/confirm-prompt.tsx';
import type { useStorage } from '@src/application/ui/tui/runtime/storage-context.tsx';
import { inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import type { PresetName } from '@src/business/settings/presets.ts';
import type { AiProvider, Settings } from '@src/domain/entity/settings.ts';
import { SettingsEditor } from '@src/application/ui/tui/views/settings-editor.tsx';
import { ScrollAnchor } from '@src/application/ui/tui/views/settings-rows.tsx';
import { type PresetState, SectionBody, SectionStrip } from '@src/application/ui/tui/views/settings-sections.tsx';
import type { SettingsFeedback } from '@src/application/ui/tui/views/settings-data.ts';
import type { EditableField, SettingsSection } from '@src/application/ui/tui/views/settings-view-model.ts';

interface SettingsViewBodyProps {
  readonly helpOpen: boolean;
  readonly pendingPreset: PresetName | undefined;
  readonly pendingChanges: readonly string[];
  readonly presets: PresetState;
  readonly anchorKey: string | undefined;
  readonly onApplyPreset: (preset: PresetName) => Promise<void>;
  readonly onCancelPreset: () => void;
  readonly editingField: EditableField | undefined;
  readonly installedProviders: ReadonlySet<AiProvider> | undefined;
  readonly onSubmitField: (raw: string, field: EditableField) => Promise<void>;
  readonly onCancelField: () => void;
  readonly loadError: string | undefined;
  readonly settings: Settings | undefined;
  readonly activeSection: SettingsSection | undefined;
  readonly sections: readonly SettingsSection[];
  readonly sectionIdx: number;
  readonly valueFor: (key: string) => React.ReactNode;
  readonly storage: ReturnType<typeof useStorage>;
  readonly feedback: SettingsFeedback;
}

const PresetConfirm = ({
  preset,
  changes,
  onApply,
  onCancel,
}: {
  readonly preset: PresetName;
  readonly changes: readonly string[];
  readonly onApply: (preset: PresetName) => Promise<void>;
  readonly onCancel: () => void;
}): React.JSX.Element => (
  <ScrollAnchor active>
    <ConfirmPrompt
      message={presetQuestion(preset, changes)}
      defaultYes={false}
      onSubmit={(yes) => {
        onCancel();
        if (yes) void onApply(preset);
      }}
      onCancel={onCancel}
    />
  </ScrollAnchor>
);

const presetQuestion = (preset: PresetName, changes: readonly string[]): string =>
  changes.length === 0
    ? `Apply preset ${preset}? Your settings already match it.`
    : `Apply preset ${preset}? These settings change:\n\n${changes.join('\n')}`;

/**
 * The Settings view's mutually-exclusive display states, in priority order: help overlay, preset
 * confirmation, field editor, load error, loading spinner, then the section strip + active-section
 * body. Isolated from `SettingsView` so the hook-heavy orchestrator stays a short composition.
 */
export const SettingsViewBody = ({
  helpOpen,
  pendingPreset,
  pendingChanges,
  presets,
  anchorKey,
  onApplyPreset,
  onCancelPreset,
  editingField,
  installedProviders,
  onSubmitField,
  onCancelField,
  loadError,
  settings,
  activeSection,
  sections,
  sectionIdx,
  valueFor,
  storage,
  feedback,
}: SettingsViewBodyProps): React.JSX.Element => {
  if (helpOpen) return <HelpOverlay />;

  if (pendingPreset !== undefined) {
    return (
      <PresetConfirm
        preset={pendingPreset}
        changes={pendingChanges}
        onApply={onApplyPreset}
        onCancel={onCancelPreset}
      />
    );
  }

  if (editingField !== undefined) {
    return (
      <ScrollAnchor active>
        <SettingsEditor
          field={editingField}
          installedProviders={installedProviders}
          onSubmit={(value) => void onSubmitField(value, editingField)}
          onCancel={onCancelField}
        />
      </ScrollAnchor>
    );
  }

  if (loadError !== undefined) {
    return (
      <Box paddingX={spacing.indent}>
        <Text color={inkColors.error}>Failed to load settings: {loadError}</Text>
      </Box>
    );
  }

  if (settings === undefined || activeSection === undefined) {
    return (
      <Box paddingX={spacing.indent}>
        <Spinner label="Loading…" />
      </Box>
    );
  }

  return (
    <Box flexDirection="column">
      {/* On the first row the tabs are the anchor, so moving back up brings them into view. */}
      <ScrollAnchor key={activeSection.id} active={anchorKey === undefined}>
        <SectionStrip sections={sections} activeIdx={sectionIdx} />
      </ScrollAnchor>
      {/* A new feedback line shrinks the viewport; remounting reveals the focused row again. */}
      <Box key={feedback?.text ?? ''} flexDirection="column" marginTop={spacing.section}>
        <SectionBody
          section={activeSection}
          valueFor={valueFor}
          storage={storage}
          presets={presets}
          settings={settings}
          installed={installedProviders}
          anchorKey={anchorKey}
        />
      </Box>
    </Box>
  );
};
