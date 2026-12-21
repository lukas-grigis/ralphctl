/**
 * Settings view data hooks — the loaded record and its mutations, the installed-tool probe and the
 * per-provider model lists.
 */

import React, { useEffect, useState } from 'react';
import { createSettingsShowFlow } from '@src/application/flows/settings-show/flow.ts';
import type { PresetName } from '@src/business/settings/presets.ts';
import type { PresetNotices } from '@src/application/flows/settings-apply-preset/ctx.ts';
import { type AiProvider, type Settings, uniqueProvidersFromAi } from '@src/domain/entity/settings.ts';
import type { LogLevel } from '@src/domain/value/log-level.ts';
import type { SettingsRepository } from '@src/domain/repository/settings/settings-repository.ts';
import { detectInstalledProviders } from '@src/integration/system/detect-cli.ts';
import { applyPreset, submitField } from '@src/application/ui/tui/views/settings-mutations.ts';
import { presetProviders } from '@src/application/ui/tui/views/settings-presets.ts';
import type { EditableField } from '@src/application/ui/tui/views/settings-view-model.ts';

/** Result line shown in the pinned status row — `undefined` clears it. */
export type SettingsFeedback = { readonly tone: 'ok' | 'error'; readonly text: string } | undefined;

interface SettingsDataParams {
  readonly settingsRepo: SettingsRepository;
  readonly setLogLevel: (level: LogLevel) => void;
  readonly setFeedback: (feedback: SettingsFeedback) => void;
  readonly setPresetNotices: (notices: PresetNotices) => void;
  readonly closeEditor: () => void;
  /** Live model lookup — preset rows the account can't run move to a stand-in. */
  readonly availableModelsFor?: (provider: AiProvider) => Promise<readonly string[]>;
}

interface SettingsDataResult {
  readonly settings: Settings | undefined;
  readonly loadError: string | undefined;
  readonly handlePreset: (preset: PresetName) => Promise<void>;
  readonly handleSubmit: (raw: string, field: EditableField) => Promise<void>;
}

/**
 * Owns the loaded `Settings` record and its load/mutate lifecycle: initial load, preset apply,
 * and per-field submit. Every mutation re-runs `refresh` on success so the view always reflects
 * the persisted record rather than an optimistic local patch.
 */
export const useSettingsData = (params: SettingsDataParams): SettingsDataResult => {
  const { settingsRepo, setLogLevel, setFeedback, setPresetNotices, closeEditor, availableModelsFor } = params;
  const [settings, setSettings] = useState<Settings | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | undefined>(undefined);

  const refresh = React.useCallback(async (): Promise<void> => {
    const flow = createSettingsShowFlow({ settingsRepo });
    const result = await flow.execute({ input: undefined });
    if (result.ok) setSettings(result.value.ctx.output!);
    else setLoadError(result.error.error.message);
  }, [settingsRepo]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handlePreset = async (preset: PresetName): Promise<void> => {
    const outcome = await applyPreset(preset, settingsRepo, availableModelsFor);
    if (outcome.kind === 'error') {
      setFeedback({ tone: 'error', text: outcome.text });
      return;
    }
    setFeedback({ tone: 'ok', text: outcome.text });
    setPresetNotices(outcome.notices);
    await refresh();
  };

  const handleSubmit = async (raw: string, field: EditableField): Promise<void> => {
    if (settings === undefined) {
      setFeedback({ tone: 'error', text: 'settings not loaded yet' });
      closeEditor();
      return;
    }
    const outcome = await submitField(settings, field, raw, settingsRepo);
    if (outcome.kind === 'error') {
      setFeedback({ tone: 'error', text: outcome.text });
      closeEditor();
      return;
    }
    if (outcome.next !== undefined && field.key === 'logging.level') {
      setLogLevel(outcome.next.logging.level satisfies LogLevel);
    }
    setFeedback({ tone: 'ok', text: outcome.text });
    closeEditor();
    await refresh();
  };

  return { settings, loadError, handlePreset, handleSubmit };
};

/**
 * Set of providers whose CLI binary resolved on PATH at mount time. Probed once per Settings
 * session — the per-row Settings editor never re-probes; the user has to leave and re-enter
 * Settings to refresh the gate (matches the apply-preset / launch-time probe sites). Resolves to
 * `undefined` while the probe is in flight; the provider picker treats `undefined` as "all
 * enabled" so the picker is usable in the rare frame between mount and probe-completion.
 */
export const useInstalledProviders = (): ReadonlySet<AiProvider> | undefined => {
  const [installedProviders, setInstalledProviders] = useState<ReadonlySet<AiProvider> | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void detectInstalledProviders().then((installed) => {
      if (!cancelled) setInstalledProviders(installed);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return installedProviders;
};

/**
 * Per-provider account-available model subset, resolved lazily after settings load — one probe
 * per distinct provider in the loaded config. Keyed by provider; absent entries fall back to the
 * full catalog inside {@link buildSections}. Empty while the availability probes are in flight —
 * the full catalog renders, then re-renders filtered once each provider resolves. The probe never
 * throws (fail open); never blocks the view.
 */
export const useAvailableModelsMap = (
  settings: Settings | undefined,
  availableModelsFor: (provider: AiProvider) => Promise<readonly string[]>,
  pendingPreset: PresetName | undefined
): ReadonlyMap<AiProvider, readonly string[]> => {
  const [availableModels, setAvailableModels] = useState<ReadonlyMap<AiProvider, readonly string[]>>(new Map());
  useEffect(() => {
    // `availableModelsFor` is a required `AppDeps` field in production (`wire()` always assigns
    // it), but several tests build an `AppDeps` by hand via `{} as unknown as AppDeps` and the
    // cast suppresses the missing-field typecheck — the runtime value can still be `undefined`
    // there, so this guard stays even though the parameter type says otherwise.
    if (settings === undefined || typeof availableModelsFor !== 'function') return;
    let cancelled = false;
    // A pending preset may bring in providers the saved rows don't use yet.
    const incoming = pendingPreset === undefined ? [] : presetProviders(pendingPreset, settings);
    for (const provider of new Set([...uniqueProvidersFromAi(settings.ai), ...incoming])) {
      void availableModelsFor(provider).then((models) => {
        if (cancelled) return;
        setAvailableModels((prev) => new Map(prev).set(provider, models));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [settings, availableModelsFor, pendingPreset]);
  return availableModels;
};
