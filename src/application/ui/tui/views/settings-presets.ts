/**
 * Pure comparison of a preset against the saved settings: which rows it would change, and which
 * tools it needs. A preset is "in use" when applying it would change nothing.
 */

import { applyPreset, PRESET_NAMES, type PresetName } from '@src/business/settings/presets.ts';
import { adaptAiToAvailableModels } from '@src/business/settings/adapt-to-available-models.ts';
import {
  type AiFlowSettings,
  type AiProvider,
  type AiSettings,
  type Settings,
  uniqueProvidersFromAi,
} from '@src/domain/entity/settings.ts';
import { glyphs } from '@src/application/ui/tui/theme/tokens.ts';
import { DEFAULT_TOKEN } from '@src/application/ui/tui/views/settings-view-model.ts';

export interface AiStep {
  readonly label: string;
  readonly row: (ai: AiSettings) => AiFlowSettings;
}

export const AI_STEPS: readonly AiStep[] = [
  { label: 'Refine', row: (ai) => ai.refine },
  { label: 'Plan', row: (ai) => ai.plan },
  { label: 'Implement', row: (ai) => ai.implement.generator },
  { label: 'Evaluate', row: (ai) => ai.implement.evaluator },
  { label: 'Readiness', row: (ai) => ai.readiness },
  { label: 'Ideate', row: (ai) => ai.ideate },
  { label: 'Create PR', row: (ai) => ai.createPr },
];

type Availability = ReadonlyMap<AiProvider, readonly string[]>;

export const presetProviders = (preset: PresetName, settings: Settings): readonly AiProvider[] =>
  uniqueProvidersFromAi(applyPreset(preset, settings).ai);

/** The settings applying `preset` would save, stand-in models included. */
const previewPreset = (settings: Settings, preset: PresetName, available: Availability): Settings => {
  const stamped = applyPreset(preset, settings);
  const sets = new Map([...available].map(([p, models]) => [p, new Set(models)] as const));
  return { ...stamped, ai: adaptAiToAvailableModels(stamped.ai, sets).ai };
};

const change = (label: string, from: string, to: string): string | undefined =>
  from === to ? undefined : `${label} ${from} ${glyphs.arrowRight} ${to}`;

const rowChange = (step: AiStep, from: AiSettings, to: AiSettings): string | undefined => {
  const a = step.row(from);
  const b = step.row(to);
  const parts = [
    a.provider === b.provider
      ? change('model', a.model, b.model)
      : `${a.provider} ${a.model} ${glyphs.arrowRight} ${b.provider} ${b.model}`,
    change('effort', a.effort ?? DEFAULT_TOKEN, b.effort ?? DEFAULT_TOKEN),
  ].filter((part): part is string => part !== undefined);
  return parts.length === 0 ? undefined : `${step.label}: ${parts.join(', ')}`;
};

/** One line per setting `preset` would change. */
export const presetChanges = (settings: Settings, preset: PresetName, available: Availability): readonly string[] => {
  const next = previewPreset(settings, preset, available);
  return [
    change('Default effort:', settings.ai.effort ?? DEFAULT_TOKEN, next.ai.effort ?? DEFAULT_TOKEN),
    ...AI_STEPS.map((step) => rowChange(step, settings.ai, next.ai)),
    change('Escalate on plateau:', String(settings.harness.escalateOnPlateau), String(next.harness.escalateOnPlateau)),
    change(
      'Best-of-N candidates:',
      String(settings.harness.bestOfNCandidates ?? 0),
      String(next.harness.bestOfNCandidates ?? 0)
    ),
  ].filter((line): line is string => line !== undefined);
};

export const activePresets = (settings: Settings, available: Availability): readonly PresetName[] =>
  PRESET_NAMES.filter((preset) => presetChanges(settings, preset, available).length === 0);
