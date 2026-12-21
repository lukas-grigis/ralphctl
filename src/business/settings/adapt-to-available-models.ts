import type { AiFlowSettings, AiProvider, AiSettings } from '@src/domain/entity/settings.ts';
import { FLOW_IDS, type FlowId } from '@src/domain/value/flow-id.ts';
import {
  COPILOT_LUNA,
  COPILOT_OPUS,
  COPILOT_SONNET,
  FABLE,
  GPT_6_3_ASTRA,
  GPT_6_2_SOL,
  GPT_6_LUNA,
  GROK_CHEAP,
  GROK_FLAGSHIP,
  GROK_MID,
  HAIKU,
  OPENCODE_BIG,
  OPENCODE_MINI,
  OPUS,
  SONNET,
} from '@src/business/settings/preset-model-ids.ts';

const CLAUDE_OPUS_5_5 = 'claude-opus-5-5';
const CLAUDE_OPUS_5 = 'claude-opus-5';
const CLAUDE_OPUS_4_8 = 'claude-opus-4-8';
const CLAUDE_FABLE_5_1 = 'claude-fable-5-1';
// Same undotted slug on both catalogs.
const SONNET_5 = 'claude-sonnet-5';
const GPT_6_2_ASTRA = 'gpt-6.2-astra';
const GPT_6_ASTRA = 'gpt-6-astra';
const GPT_6_1_SOL = 'gpt-6.1-sol';
const GPT_6_SOL = 'gpt-6-sol';
const GPT_5_6_SOL = 'gpt-5.6-sol';

/**
 * Same-provider stand-ins for every model a preset or provider default stamps, nearest first.
 * Used when the account can't run the stamped model (plan gating, a gradual rollout, a revoked
 * model policy). Stand-ins stay at the same or a cheaper tier, except for a cheapest tier
 * (`claude-haiku-5-5`), which can only step up. The claude-code and xai-grok probes are
 * passthroughs, so their entries stay inert until a real probe exists. When no listed stand-in is
 * available the row keeps its model and the caller reports it. Effort rides along unchanged —
 * resolution narrows it to whatever the stand-in accepts (`clampEffortToModel`).
 */
export const PRESET_MODEL_FALLBACKS: Readonly<Record<AiProvider, Readonly<Record<string, readonly string[]>>>> = {
  'claude-code': {
    [FABLE]: [CLAUDE_FABLE_5_1, OPUS, CLAUDE_OPUS_5_5, CLAUDE_OPUS_5, CLAUDE_OPUS_4_8],
    [OPUS]: [CLAUDE_OPUS_5_5, CLAUDE_OPUS_5, CLAUDE_OPUS_4_8, SONNET],
    [SONNET]: ['claude-sonnet-5-5', SONNET_5, 'claude-sonnet-4-6'],
    // Haiku 5.5 has no cheaper sibling; Sonnet first (newer, effort-capable), then Haiku 4.5.
    [HAIKU]: [SONNET, 'claude-haiku-4-5'],
  },
  'github-copilot': {
    // Older Opus ids are retired and the survivor is plan-gated, so the stand-in is Sonnet.
    [COPILOT_OPUS]: [COPILOT_SONNET, SONNET_5],
    [COPILOT_SONNET]: [SONNET_5],
    [COPILOT_LUNA]: ['gpt-5.6-luna'],
  },
  'openai-codex': {
    // CLIs below 0.166.0 do not list the 6.2 ids, so each steps to its 6.1-era sibling first.
    [GPT_6_3_ASTRA]: [GPT_6_2_ASTRA, GPT_6_ASTRA, GPT_6_1_SOL, GPT_6_SOL, GPT_5_6_SOL],
    [GPT_6_2_SOL]: [GPT_6_1_SOL, GPT_6_SOL, GPT_5_6_SOL],
    [GPT_6_LUNA]: ['gpt-5.6-luna'],
  },
  'xai-grok': {
    [GROK_FLAGSHIP]: [GROK_MID, GROK_CHEAP],
  },
  opencode: {
    [OPENCODE_BIG]: [OPENCODE_MINI],
    [OPENCODE_MINI]: [OPENCODE_BIG],
  },
};

/** Where a row sits: a flat flow, or one of implement's two roles. */
export interface AiRowLocation {
  readonly flow: FlowId;
  readonly role?: 'generator' | 'evaluator';
}

/** A row moved to a stand-in because the account can't run its model. */
export interface ModelSubstitution extends AiRowLocation {
  readonly provider: AiProvider;
  readonly from: string;
  readonly to: string;
}

/** A row whose model the account can't run and that has no available stand-in. */
export interface UnavailableModel extends AiRowLocation {
  readonly provider: AiProvider;
  readonly model: string;
}

export interface AdaptedAiSettings {
  readonly ai: AiSettings;
  readonly substitutions: readonly ModelSubstitution[];
  readonly unavailable: readonly UnavailableModel[];
}

/** Settings-key spelling of a row location, e.g. `ai.implement.generator` / `ai.refine`. */
export const aiRowKey = ({ flow, role }: AiRowLocation): string =>
  role === undefined ? `ai.${flow}` : `ai.${flow}.${role}`;

/**
 * Move every row whose model the account can't run onto its nearest available stand-in
 * ({@link PRESET_MODEL_FALLBACKS}). `available` holds the live answer per provider; a provider
 * missing from it is left untouched, so a probe that could not answer never rewrites anything.
 * Pure — the caller does the probing.
 */
export const adaptAiToAvailableModels = (
  ai: AiSettings,
  available: ReadonlyMap<AiProvider, ReadonlySet<string>>
): AdaptedAiSettings => {
  const substitutions: ModelSubstitution[] = [];
  const unavailable: UnavailableModel[] = [];

  const adaptRow = <R extends AiFlowSettings>(row: R, location: AiRowLocation): R => {
    const models = available.get(row.provider);
    if (models === undefined || models.has(row.model)) return row;
    const standIn = (PRESET_MODEL_FALLBACKS[row.provider][row.model] ?? []).find((m) => models.has(m));
    if (standIn === undefined) {
      unavailable.push({ ...location, provider: row.provider, model: row.model });
      return row;
    }
    substitutions.push({ ...location, provider: row.provider, from: row.model, to: standIn });
    return { ...row, model: standIn };
  };

  let next: AiSettings = ai;
  for (const flow of FLOW_IDS) {
    if (flow === 'implement') {
      next = {
        ...next,
        implement: {
          ...next.implement,
          generator: adaptRow(next.implement.generator, { flow, role: 'generator' }),
          evaluator: adaptRow(next.implement.evaluator, { flow, role: 'evaluator' }),
        },
      };
    } else {
      next = { ...next, [flow]: adaptRow(next[flow], { flow }) };
    }
  }
  return { ai: next, substitutions, unavailable };
};
