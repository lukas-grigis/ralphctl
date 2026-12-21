/**
 * Settings view keyboard model — which section and field the cursor is on, and the keys that move it.
 */

import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { useInput, type Key } from 'ink';
import type { PresetName } from '@src/business/settings/presets.ts';
import type { AiProvider, Settings } from '@src/domain/entity/settings.ts';
import type { SettingsFeedback } from '@src/application/ui/tui/views/settings-data.ts';
import {
  buildSections,
  type EditableField,
  type SettingsSection,
} from '@src/application/ui/tui/views/settings-view-model.ts';

/** `-1` (previous) / `1` (next) section-switch delta for `←`/`[` and `→`/`]`; `undefined` otherwise. */
const sectionKeyDelta = (input: string, key: Pick<Key, 'leftArrow' | 'rightArrow'>): -1 | 1 | undefined => {
  if (key.leftArrow || input === '[') return -1;
  if (key.rightArrow || input === ']') return 1;
  return undefined;
};

/**
 * Next cursor index for `↑/↓`/j/k (clamped ±1) and PageUp/PageDown/Home/End (snap to an end);
 * `undefined` when `input`/`key` isn't a cursor-movement key.
 */
const cursorKeyIndex = (
  input: string,
  key: Pick<Key, 'upArrow' | 'downArrow' | 'pageUp' | 'pageDown' | 'home' | 'end'>,
  cursor: number,
  length: number
): number | undefined => {
  if (key.upArrow || input === 'k') return Math.max(0, cursor - 1);
  if (key.downArrow || input === 'j') return Math.min(length - 1, cursor + 1);
  if (key.pageUp || key.home) return 0;
  if (key.pageDown || key.end) return length - 1;
  return undefined;
};

interface SectionNavigationResult {
  readonly sections: readonly SettingsSection[];
  readonly sectionIdx: number;
  readonly setSectionIdx: React.Dispatch<React.SetStateAction<number>>;
  readonly cursor: number;
  readonly setCursor: React.Dispatch<React.SetStateAction<number>>;
  readonly activeSection: SettingsSection | undefined;
  readonly activeFields: readonly EditableField[];
}

/**
 * Builds the section list from the loaded settings + resolved model catalog, and owns the
 * section/cursor pointers into it — including the two clamp effects that keep both pointers in
 * bounds when the underlying field set shrinks (e.g. a provider switch resets a section's model
 * options, or the section list itself changes shape).
 */
export const useSectionNavigation = (
  settings: Settings | undefined,
  availableModels: ReadonlyMap<AiProvider, readonly string[]>
): SectionNavigationResult => {
  const sections = useMemo<readonly SettingsSection[]>(
    () => (settings === undefined ? [] : buildSections(settings, availableModels)),
    [settings, availableModels]
  );
  const [sectionIdx, setSectionIdx] = useState(0);
  const [cursor, setCursor] = useState(0);
  const activeSection = sections[sectionIdx];
  /**
   * `useMemo` keeps the same array reference across renders while the section's field set is
   * unchanged, which keeps the cursor-clamp effect below stable (running it on every render
   * would either no-op uselessly or fight the user's ↑/↓ presses).
   */
  const activeFields = useMemo<readonly EditableField[]>(() => activeSection?.fields ?? [], [activeSection]);

  // Clamp cursor when the active section's field set changes (e.g. a provider switch resets
  // the model + effort options on the same section).
  useEffect(() => {
    if (cursor >= activeFields.length && activeFields.length > 0) setCursor(activeFields.length - 1);
  }, [activeFields, cursor]);

  // Clamp the section pointer if the section list ever shrinks below the current index.
  useEffect(() => {
    if (sectionIdx >= sections.length && sections.length > 0) setSectionIdx(sections.length - 1);
  }, [sections, sectionIdx]);

  return { sections, sectionIdx, setSectionIdx, cursor, setCursor, activeSection, activeFields };
};

interface SettingsKeyHandlerParams {
  readonly modalOpen: boolean;
  readonly editingField: EditableField | undefined;
  readonly pendingPreset: PresetName | undefined;
  readonly sections: readonly SettingsSection[];
  readonly activeFields: readonly EditableField[];
  readonly cursor: number;
  readonly setSectionIdx: React.Dispatch<React.SetStateAction<number>>;
  readonly setCursor: React.Dispatch<React.SetStateAction<number>>;
  readonly setFeedback: (feedback: SettingsFeedback) => void;
  readonly onActivate: (field: EditableField) => void;
}

/**
 * Owns the Settings view's global keyboard routing: `←/→`/`[`/`]` switch sections, `↑/↓`/j/k
 * (plus PageUp/PageDown/Home/End) move the cursor within the active section's fields, `↵`/`e`
 * activates the focused field. Muted while a modal overlay, editor, or preset confirmation is
 * active — those own their own `useInput` handlers.
 */
export const useSettingsKeyHandler = (params: SettingsKeyHandlerParams): void => {
  const {
    modalOpen,
    editingField,
    pendingPreset,
    sections,
    activeFields,
    cursor,
    setSectionIdx,
    setCursor,
    setFeedback,
    onActivate,
  } = params;

  useInput((input, key) => {
    if (modalOpen || editingField !== undefined || pendingPreset !== undefined) return;
    if (sections.length === 0) return;
    const sectionDelta = sectionKeyDelta(input, key);
    if (sectionDelta !== undefined) {
      setSectionIdx((i) => (i + sectionDelta + sections.length) % sections.length);
      setCursor(0);
      setFeedback(undefined);
      return;
    }
    if (activeFields.length === 0) return;
    const nextCursor = cursorKeyIndex(input, key, cursor, activeFields.length);
    if (nextCursor !== undefined) {
      setCursor(nextCursor);
      return;
    }
    if (key.return || input === 'e') {
      const field = activeFields[cursor];
      if (field !== undefined) onActivate(field);
    }
  });
};
