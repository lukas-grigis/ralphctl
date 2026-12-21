/**
 * Settings view orchestrator — owns hooks, state, key handling, and prompt mounting. The
 * render-side render is factored into sibling files; this file's only responsibility is to
 * wire those pieces together with the EventBus + dependency-injected flow factories.
 *
 * `←/→` switch sections; `↑/↓` move between fields inside the active section; `↵/e` mounts the
 * prompt appropriate to the field's type (SelectPrompt for enums + model catalogs, TextPrompt
 * for numbers / free-text strings). Most routes funnel through `applySettingsKey` (validation)
 * → `settingsSet` use-case (persistence) so the TUI and `ralphctl settings set` share a
 * single mutation grammar.
 *
 * Siblings:
 *   - `settings-view-model.ts`   — pure types + section builder
 *   - `settings-sections.tsx`    — section strip + active-section body switch
 *   - `settings-view-body.tsx`   — the display states (help, confirm, editor, loading, sections)
 *   - `settings-data.ts`         — load / mutate / probe hooks
 *   - `settings-navigation.ts`   — section + cursor state and key handling
 *   - `preset-bar.tsx`           — preset section body
 *   - `settings-overview.tsx`    — overview section body
 *   - `settings-presets.ts`      — preset vs. saved settings comparison
 *   - `settings-rows.tsx`        — field rows that keep the focused one on screen
 *   - `ai-row.tsx`               — per-flow + Implement section bodies
 *   - `harness-row.tsx`          — harness budgets section body
 *   - `settings-editor.tsx`      — field-aware prompt mounting + provider-availability gate
 *   - `settings-mutations.ts`    — apply-key / set-provider / apply-preset routing
 *
 * AI configuration is per-flow. Each flow renders as a dedicated section with three editable
 * rows. Switching a row's provider routes through `settings-set-provider` (which rebuilds that
 * row's `{ provider, model }` from the new provider's defaults so the persistence schema stays
 * satisfied). Off-catalog persisted model values stay visible on read; the catalog gate only
 * constrains the editor surface.
 *
 * `SettingsView` itself is a short composition of those hooks plus `SettingsViewBody`, so the
 * orchestrator stays a thin wire-up.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Text } from 'ink';
import { ViewShell } from '@src/application/ui/tui/components/view-shell.tsx';
import type { StructuredFeedback } from '@src/application/ui/tui/components/feedback-line.tsx';
import { useDeps } from '@src/application/ui/tui/runtime/deps-context.tsx';
import { useStorage } from '@src/application/ui/tui/runtime/storage-context.tsx';
import { useLogLevel } from '@src/application/ui/tui/runtime/log-level-context.tsx';
import { glyphs, inkColors } from '@src/application/ui/tui/theme/tokens.ts';
import { useOverlayState } from '@src/application/ui/tui/runtime/ui-state-context.tsx';
import { useViewHints } from '@src/application/ui/tui/runtime/use-view-hints.tsx';
import type { PresetName } from '@src/business/settings/presets.ts';
import { NO_PRESET_NOTICES, type PresetNotices } from '@src/application/flows/settings-apply-preset/ctx.ts';
import type { AiProvider, Settings } from '@src/domain/entity/settings.ts';
import {
  type SettingsFeedback,
  useAvailableModelsMap,
  useInstalledProviders,
  useSettingsData,
} from '@src/application/ui/tui/views/settings-data.ts';
import { useSectionNavigation, useSettingsKeyHandler } from '@src/application/ui/tui/views/settings-navigation.ts';
import { activePresets, presetChanges } from '@src/application/ui/tui/views/settings-presets.ts';
import { SettingsViewBody } from '@src/application/ui/tui/views/settings-view-body.tsx';
import { activateField, type EditableField } from '@src/application/ui/tui/views/settings-view-model.ts';

/** Sections longer than this show the cursor position, the only cue that more rows exist. */
const POSITION_CUE_THRESHOLD = 6;

/** Renders the current value + active-cursor glyph for `key` inside the active section's field list. */
const renderFieldValue = (activeFields: readonly EditableField[], cursor: number, key: string): React.ReactNode => {
  const focused = activeFields[cursor]?.key === key;
  const field = activeFields.find((f) => f.key === key);
  const value = field?.current ?? '';
  return (
    <Text {...(focused ? { color: inkColors.primary } : {})} bold={focused}>
      {focused ? `${glyphs.actionCursor} ` : '  '}
      {value}
      {focused && activeFields.length > POSITION_CUE_THRESHOLD && (
        <Text dimColor>
          {'  '}
          {String(cursor + 1)}/{String(activeFields.length)}
        </Text>
      )}
    </Text>
  );
};

/** A read-only section has nothing to move to or edit, so the arrows scroll the page. */
const useSettingsHints = (editable: boolean): void => {
  useViewHints([
    { keys: '←/→', label: 'section' },
    { keys: '↑/↓', label: editable ? 'move' : 'scroll' },
    ...(editable ? [{ keys: '↵/e', label: 'edit' }] : []),
  ]);
};

const pinnedFeedback = (feedback: SettingsFeedback): { readonly feedback?: StructuredFeedback } =>
  feedback === undefined
    ? {}
    : { feedback: { tone: feedback.tone === 'ok' ? 'success' : 'error', text: feedback.text } };

/** Which presets are in use, and what the pending one would change. */
const usePresetComparison = (
  settings: Settings | undefined,
  availableModels: ReadonlyMap<AiProvider, readonly string[]>,
  pendingPreset: PresetName | undefined
): { readonly active: readonly PresetName[]; readonly pendingChanges: readonly string[] } => {
  const active = useMemo(
    () => (settings === undefined ? [] : activePresets(settings, availableModels)),
    [settings, availableModels]
  );
  const pendingChanges =
    settings === undefined || pendingPreset === undefined
      ? []
      : presetChanges(settings, pendingPreset, availableModels);
  return { active, pendingChanges };
};

export const SettingsView = (): React.JSX.Element => {
  const deps = useDeps();
  const storage = useStorage();
  const ui = useOverlayState();
  const logLevel = useLogLevel();

  const [editingField, setEditingField] = useState<EditableField | undefined>(undefined);
  /** Pending preset confirmation — populated when the user activates a preset button. */
  const [pendingPreset, setPendingPreset] = useState<PresetName | undefined>(undefined);
  const [feedback, setFeedback] = useState<SettingsFeedback>(undefined);
  /**
   * Warnings from the most recent apply-preset. Rendered as a dimmed multi-line note below the
   * preset action group; cleared when the user activates a new preset or edits any other row.
   */
  const [presetNotices, setPresetNotices] = useState<PresetNotices>(NO_PRESET_NOTICES);
  const [appliedPreset, setAppliedPreset] = useState<PresetName | undefined>(undefined);

  const closeEditor = (): void => setEditingField(undefined);

  const { settings, loadError, handlePreset, handleSubmit } = useSettingsData({
    settingsRepo: deps.settingsRepo,
    setLogLevel: logLevel.setLevel,
    setFeedback,
    setPresetNotices,
    closeEditor,
    availableModelsFor: deps.availableModelsFor,
  });
  const installedProviders = useInstalledProviders();
  const availableModels = useAvailableModelsMap(settings, deps.availableModelsFor, pendingPreset);
  const { sections, sectionIdx, setSectionIdx, cursor, setCursor, activeSection, activeFields } = useSectionNavigation(
    settings,
    availableModels
  );

  const editable = activeFields.length > 0;
  useSettingsHints(editable);

  const { active, pendingChanges } = usePresetComparison(settings, availableModels, pendingPreset);

  useSettingsKeyHandler({
    modalOpen: ui.modalOpen,
    editingField,
    pendingPreset,
    sections,
    activeFields,
    cursor,
    setSectionIdx,
    setCursor,
    setFeedback,
    onActivate: (field) => activateField(field, { setFeedback, setPresetNotices, setPendingPreset, setEditingField }),
  });

  // Tie the prompt-active claim to the editing-field state so React's effect cleanup matches
  // the claim 1:1. Earlier we toggled imperatively from inside event handlers and the boolean
  // got clobbered by the PromptHost when its queue was empty.
  const claimPrompt = ui.claimPrompt;
  useEffect(
    () => (editingField !== undefined || pendingPreset !== undefined ? claimPrompt() : undefined),
    [editingField, pendingPreset, claimPrompt]
  );

  return (
    <ViewShell
      title="Settings"
      subtitle={editable ? '←/→ section · ↑/↓ move · ↵ edit · esc back' : '←/→ section · ↑/↓ scroll · esc back'}
      // Editable sections move a cursor; read-only ones keep the arrows for page scrolling.
      suppressScrollArrows={editable}
      {...pinnedFeedback(feedback)}
    >
      <SettingsViewBody
        helpOpen={ui.helpOpen}
        pendingPreset={pendingPreset}
        pendingChanges={pendingChanges}
        presets={{ active, applied: appliedPreset, notices: presetNotices }}
        anchorKey={cursor === 0 ? undefined : activeFields[cursor]?.key}
        onApplyPreset={(preset) => {
          setAppliedPreset(preset);
          return handlePreset(preset);
        }}
        onCancelPreset={() => setPendingPreset(undefined)}
        editingField={editingField}
        installedProviders={installedProviders}
        onSubmitField={handleSubmit}
        onCancelField={closeEditor}
        loadError={loadError}
        settings={settings}
        activeSection={activeSection}
        sections={sections}
        sectionIdx={sectionIdx}
        valueFor={(key) => renderFieldValue(activeFields, cursor, key)}
        storage={storage}
        feedback={feedback}
      />
    </ViewShell>
  );
};
