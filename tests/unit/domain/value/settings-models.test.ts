import { describe, expect, it } from 'vitest';
import {
  RETIRED_MODEL_REMAPS,
  remapRetiredModel,
  unambiguousRetiredSuccessor,
  type AiProvider,
} from '@src/domain/entity/settings.ts';
import { CLAUDE_MODELS, isClaudeModel } from '@src/domain/value/settings-models/claude.ts';
import { CODEX_MODELS, isCodexModel } from '@src/domain/value/settings-models/codex.ts';
import { COPILOT_MODELS, isCopilotModel } from '@src/domain/value/settings-models/copilot.ts';
import { GROK_MODELS } from '@src/domain/value/settings-models/grok.ts';
import { OPENCODE_MODELS, isOpencodeModel } from '@src/domain/value/settings-models/opencode.ts';

describe('settings-models / claude catalog', () => {
  it('adds Opus 5.5 and Fable 5.1 (Claude Code 2.1.280, 2026-09-22) without dropping pinned ids', () => {
    for (const m of ['claude-opus-5-5', 'claude-fable-5-1', 'claude-opus-5', 'claude-fable-5', 'claude-opus-4-8']) {
      expect(isClaudeModel(m), m).toBe(true);
    }
  });

  it('adds Fable 5.2 without dropping Fable 5.1', () => {
    expect(isClaudeModel('claude-fable-5-2')).toBe(true);
    expect(isClaudeModel('claude-fable-5-1')).toBe(true);
  });

  it('does not catalog a [1m] variant for the natively-1M Opus 5.5 / Fable 5.1 / Fable 5.2 / Sonnet 5.5', () => {
    expect(CLAUDE_MODELS).not.toContain('claude-fable-5-2[1m]');
    expect(CLAUDE_MODELS).not.toContain('claude-opus-5-5[1m]');
    expect(CLAUDE_MODELS).not.toContain('claude-fable-5-1[1m]');
    expect(CLAUDE_MODELS).not.toContain('claude-sonnet-5-5[1m]');
  });

  it('adds Sonnet 5.5 (Claude Code 2.1.284+) and keeps Sonnet 5 live rather than retiring it', () => {
    expect(isClaudeModel('claude-sonnet-5-5')).toBe(true);
    expect(isClaudeModel('claude-sonnet-5')).toBe(true);
    // Sonnet 5 is still served (and is Claude Code's cybersecurity fallback for Sonnet 5.5), so a
    // row pinned to it must survive a load untouched — no retired-id remap on any provider.
    expect(remapRetiredModel('claude-code', 'claude-sonnet-5')).toBe('claude-sonnet-5');
    expect(RETIRED_MODEL_REMAPS.some((r) => r.from === 'claude-sonnet-5')).toBe(false);
  });

  it('carries Sonnet 5.5 on Copilot only in its dotted spelling (listModels, CLI 1.0.91)', () => {
    expect(isCopilotModel('claude-sonnet-5.5')).toBe(true);
    expect(isCopilotModel('claude-sonnet-5-5')).toBe(false);
  });
});

describe('settings-models / codex catalog', () => {
  // Verified against the live CLI model cache (codex CLI v0.160.0, 2026-10-03).
  const kept = ['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'codex-auto-review'] as const;
  const added = ['gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna'] as const;
  // Gone from the codex CLI entirely — persisted rows are remapped at parse time.
  const removed = ['gpt-5.2', 'gpt-5.3-codex', 'gpt-5.3-codex-spark', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.5'] as const;

  it('keeps the still-served entries plus the synthetic review id', () => {
    for (const m of kept) {
      expect(CODEX_MODELS).toContain(m);
    }
  });

  it('adds the GPT-6 family from the live model cache', () => {
    for (const m of added) {
      expect(CODEX_MODELS).toContain(m);
      expect(isCodexModel(m)).toBe(true);
    }
  });

  it('drops every model removed from the live CLI cache', () => {
    for (const m of removed) {
      expect(CODEX_MODELS).not.toContain(m);
      expect(isCodexModel(m)).toBe(false);
    }
  });

  it('rejects unknown ids', () => {
    expect(isCodexModel('gpt-9000')).toBe(false);
  });

  it('rejects the bare gpt-5.6 alias — API-only, deliberately absent', () => {
    expect(isCodexModel('gpt-5.6')).toBe(false);
  });
});

describe('settings-models / copilot catalog', () => {
  // Reconciled to GitHub's supported-models doc + changelog (as of 2026-12-21).
  const official = [
    // OpenAI
    'gpt-5.3-codex',
    'gpt-5.4-nano',
    'gpt-5.6-sol',
    'gpt-5.6-luna',
    'gpt-6-astra',
    'gpt-6-sol',
    'gpt-6.1-sol',
    'gpt-6.1-terra',
    'gpt-6.2-sol',
    'gpt-6.2-astra',
    'gpt-6.3-astra',
    'gpt-6-luna',
    // Anthropic
    'claude-haiku-5.5',
    'claude-opus-5.5',
    'claude-fable-5.1',
    'claude-fable-5.2',
    'claude-sonnet-5',
    'claude-sonnet-5.5',
    // Google
    'gemini-4-hydrogen',
    'gemini-4-carbon',
    'gemini-4-neon',
    'gemini-helium',
    // Microsoft
    'mai-code-2',
    'mai-code-2-flash',
    // Moonshot
    'kimi-k3.1-pro',
    // xAI
    'grok-4.7',
  ] as const;

  // New in the 2026-09 and 2026-12 GitHub changelogs.
  const added = [
    'claude-sonnet-5.5',
    'gpt-6.1-sol',
    'claude-opus-5.5',
    'claude-fable-5.1',
    'gpt-6-astra',
    'gpt-6-sol',
    'gpt-6-luna',
    'grok-4.7',
    'gpt-6.3-astra',
    'kimi-k3.1-pro',
    'gemini-helium',
  ] as const;

  // De-listed or deprecated by GitHub — must no longer appear in the static catalog. All the
  // recent ones are remapped for persisted settings (see `RETIRED_MODEL_REMAPS`).
  const removed = [
    'gpt-5.1',
    'gpt-5.2',
    'gpt-5.2-codex',
    'gpt-5.1-codex-max',
    'gpt-5.1-codex',
    'gpt-5.1-codex-mini',
    'gpt-4.1',
    'claude-sonnet-4',
    'gemini-3-pro-preview',
    'gemini-3-flash-preview',
    'claude-opus-4.6-fast',
    'gemini-3.1-pro-preview',
    'raptor-mini-preview',
    'gemini-2.5-pro',
    'gemini-3-flash',
    // 2026-09-01 deprecation, plus the superseded mai-code-1-flash.
    'claude-opus-4.5',
    'claude-opus-4.6',
    'claude-sonnet-4.5',
    'claude-sonnet-4.6',
    'gemini-3.1-pro',
    'raptor-mini',
    'mai-code-1-flash',
    // 2026-10-02 deprecation.
    'gemini-3.5-flash',
    'gemini-3.6-flash',
    'kimi-k2.7-code',
    'claude-opus-4.7',
    // 2026-10-19 deprecation.
    'gpt-5.5',
    'gpt-5.4',
    'gpt-5.4-mini',
    'gpt-5-mini',
    'gemini-3.7-flash',
    'grok-4.5',
    // 2026-11-16 deprecation.
    'claude-opus-4.8',
    'claude-opus-5',
    'gpt-5.6-terra',
    // 2026-11-30, 2026-12-14 and 2026-12-18 deprecations.
    'claude-opus-4.8-fast',
    'claude-fable-5',
    'claude-haiku-4.5',
    'gemini-3.8-flash',
    'grok-4.6',
    'kimi-k3',
    'mai-code-1.1-flash',
  ] as const;

  it('contains exactly the official supported-models list', () => {
    expect([...COPILOT_MODELS]).toEqual([...official]);
  });

  it('recognizes every official id', () => {
    for (const m of official) {
      expect(isCopilotModel(m)).toBe(true);
    }
  });

  it('adds the 2026-09 and 2026-12 entries', () => {
    for (const m of added) {
      expect(COPILOT_MODELS).toContain(m);
      expect(isCopilotModel(m)).toBe(true);
    }
  });

  it('drops every de-listed id', () => {
    for (const m of removed) {
      expect(COPILOT_MODELS).not.toContain(m);
      expect(isCopilotModel(m)).toBe(false);
    }
  });

  it('rejects unknown ids', () => {
    expect(isCopilotModel('claude-opus-9')).toBe(false);
  });
});

describe('settings-models / opencode catalog', () => {
  // Verified against `opencode models opencode` on opencode-ai v1.19.6 (2026-12-21).
  it('matches the live free-tier listing exactly', () => {
    expect([...OPENCODE_MODELS].sort()).toEqual([
      'opencode/big-pickle',
      'opencode/deepseek-v4.1-flash-free',
      'opencode/flint-v1.1-free',
      'opencode/hy4-flash-free',
      'opencode/iceman-free',
      'opencode/mimo-v2.6-flash-free',
      'opencode/muse-ember-1.1-free',
      'opencode/nemotron-3.5-lightning-free',
      'opencode/nemotron-3.5-super-vl-free',
      'opencode/subq-savant-1.4-free',
      'opencode/tidepool-alpha-free',
    ]);
  });

  it('drops the free-tier ids that left the live listing', () => {
    for (const gone of [
      'opencode/deepseek-v4-flash-free',
      'opencode/laguna-s-2.1-free',
      'opencode/ling-3.0-tiny-free',
      'opencode/longcat-2.0-free',
      'opencode/north-mini-code-free',
      'opencode/hy3-free',
      'opencode/mimo-v2.5-free',
      'opencode/muse-spark-1.2-contributor-free',
      'opencode/exo-free',
      'opencode/ling-3.0-flash-fin-free',
      'opencode/ling-3.1-flash-free',
      'opencode/longcat-2.5-preview-free',
      'opencode/longcat-2.5-free',
      'opencode/beam-free',
      'opencode/flint-40b-free',
      'opencode/muse-spark-1.3-contributor-free',
      'opencode/nemotron-3-ultra-free',
      'opencode/space-bunny-free',
      'opencode/step-5-preview-free',
    ]) {
      expect(isOpencodeModel(gone), gone).toBe(false);
    }
  });
});

describe('RETIRED_MODEL_REMAPS — every remap lands on a live model in one hop', () => {
  const catalogFor: Readonly<Record<AiProvider, readonly string[]>> = {
    'claude-code': CLAUDE_MODELS,
    'github-copilot': COPILOT_MODELS,
    'openai-codex': CODEX_MODELS,
    opencode: OPENCODE_MODELS,
    'xai-grok': GROK_MODELS,
  };

  it('every target is a member of its own provider catalog', () => {
    for (const { provider, from, to } of RETIRED_MODEL_REMAPS) {
      expect(catalogFor[provider], `${provider}: ${from} → ${to}`).toContain(to);
    }
  });

  it('no source is still a live catalog id (a live id must never be silently rewritten)', () => {
    for (const { provider, from } of RETIRED_MODEL_REMAPS) {
      expect(catalogFor[provider], `${provider}: ${from}`).not.toContain(from);
    }
  });

  it('no target is itself a remap source for the same provider (chain-collapsed)', () => {
    for (const { provider, to } of RETIRED_MODEL_REMAPS) {
      const chained = RETIRED_MODEL_REMAPS.some((r) => r.provider === provider && r.from === to);
      expect(chained, `${provider}: ${to} is remapped again`).toBe(false);
    }
  });
});

describe('remapRetiredModel — provider-guarded one-hop remap', () => {
  it('maps a retired slug to its successor on the provider that retired it', () => {
    expect(remapRetiredModel('github-copilot', 'claude-sonnet-4.6')).toBe('claude-sonnet-5');
    expect(remapRetiredModel('openai-codex', 'gpt-5.4')).toBe('gpt-6-sol');
  });

  it('picks the successor per provider when two providers retired the same slug differently', () => {
    // Codex dropped `gpt-5.4` for `gpt-6-sol`; Copilot's 2026-10-19 deprecation names `gpt-5.6-sol`.
    expect(remapRetiredModel('github-copilot', 'gpt-5.4')).toBe('gpt-5.6-sol');
    expect(remapRetiredModel('github-copilot', 'gpt-5.4-mini')).toBe('gpt-5.6-luna');
    expect(remapRetiredModel('openai-codex', 'gpt-5.4-mini')).toBe('gpt-6-luna');
  });

  it('leaves the slug alone on a provider that still serves it, and for live or unknown ids', () => {
    // `grok-4.5` left Copilot on 2026-10-19 but stays on the xai-grok backend.
    expect(remapRetiredModel('github-copilot', 'grok-4.5')).toBe('grok-4.7');
    expect(remapRetiredModel('xai-grok', 'grok-4.5')).toBe('grok-4.5');
    expect(remapRetiredModel('claude-code', 'claude-opus-5-5')).toBe('claude-opus-5-5');
    // `claude-opus-5` / `gpt-5.6-terra` left Copilot but stay on claude-code / openai-codex.
    expect(remapRetiredModel('github-copilot', 'claude-opus-5')).toBe('claude-opus-5.5');
    expect(remapRetiredModel('claude-code', 'claude-opus-5')).toBe('claude-opus-5');
    expect(remapRetiredModel('github-copilot', 'gpt-5.6-terra')).toBe('gpt-6.1-terra');
    expect(remapRetiredModel('openai-codex', 'gpt-5.6-terra')).toBe('gpt-5.6-terra');
    expect(remapRetiredModel('not-a-provider', 'gpt-5.4')).toBe('gpt-5.4');
  });
});

describe('unambiguousRetiredSuccessor — provider-less remap', () => {
  it('returns the successor when exactly one provider retired the slug and no catalog lists it', () => {
    expect(unambiguousRetiredSuccessor('claude-sonnet-4.5')).toBe('claude-sonnet-5');
    expect(unambiguousRetiredSuccessor('claude-opus-4-7')).toBe('claude-opus-4-8');
  });

  it('returns undefined for a slug retired on one provider but live on another', () => {
    // `grok-4.5` left Copilot but is still an xai-grok id.
    expect(unambiguousRetiredSuccessor('grok-4.5')).toBeUndefined();
  });

  it('returns undefined when the providers that retired a slug name different successors', () => {
    // `gpt-5.4`: codex → `gpt-6-sol`, Copilot → `gpt-5.6-sol`; `gpt-5.5`: codex → `gpt-6.1-sol`, Copilot → `gpt-5.6-sol`.
    expect(unambiguousRetiredSuccessor('gpt-5.5')).toBeUndefined();
    expect(unambiguousRetiredSuccessor('gpt-5.4')).toBeUndefined();
    expect(unambiguousRetiredSuccessor('gpt-5.4-mini')).toBeUndefined();
  });

  it('returns undefined for a live or unknown slug', () => {
    expect(unambiguousRetiredSuccessor('claude-sonnet-5')).toBeUndefined();
    expect(unambiguousRetiredSuccessor('made-up-model')).toBeUndefined();
  });
});
