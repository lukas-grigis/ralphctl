// Verified against `claude --help` / `claude config get` (Claude Code v2.x); Opus 5.5 / Fable 5.1
// live-probed on Claude Code 2.1.280 (2026-09-22); Fable 5.2 from model-config + the 2.1.330 binary (2026-11-21); Sonnet 5.5 on Claude Code 2.1.285 (2026-09-30);
// Haiku 5.5 from the Claude Code CHANGELOG (>= 2.1.293) + platform model overview (2026-10-11);
// Opus 5.6 / Sonnet 5.6 from model-config + the platform model overview (2026-12-21).
// Docs: https://docs.claude.com/en/docs/claude-code/cli-reference

/**
 * Models supported by the Claude Code CLI adapter. Domain-owned: persisted Settings reference
 * these identifiers; adapters consume them when invoking the CLI subprocess. The adapter still
 * validates `AiSession.model` against this set at the boundary so a stale persisted value or
 * mistyped CLI input is caught with `InvalidStateError` rather than dispatched as
 * `--model <bogus>`.
 *
 * `claude-opus-5-6` and `claude-sonnet-5-6` (both Claude Code >= 2.1.354, 2026-12-21) are the current
 * Opus and Sonnet: priced like their 5.5 predecessors ($4/$20 and $2/$10 per MTok), natively 1M (no
 * `[1m]` variant), 128K output, all five effort levels, CLI default effort `medium`. Opus 5.6 requires
 * 30-day data retention like Fable, and Enterprise orgs must allow it; Sonnet 5.6 has neither limit.
 *
 * `claude-opus-5-5` (Claude Code >= 2.1.280) stays for pinned configs and is the Opus for
 * zero-data-retention orgs. It tops the ladder for older pinned rows, so they never climb into a
 * model their org may not be allowed to run — see `escalation-map.ts`.
 * `claude-opus-5` and `claude-opus-4-8` are kept so pinned configs keep working; both carry a
 * ladder rung to Opus 5.5.
 *
 * `claude-fable-5-2` (Claude Code >= 2.1.321) is the frontier tier above Opus, natively 1M so it has
 * no `[1m]` variant, CLI default effort `medium`. `claude-fable-5-1` and
 * `claude-fable-5` stay for pinned configs. Every Fable requires 30-day data retention
 * (zero-data-retention orgs get a 400). Fable is never a provider default or a built-in escalation
 * rung; only the frontier presets pick it (on their deep flows). Elsewhere opt in per row, or via
 * `settings.harness.escalationMap` (e.g. `'claude-opus-5-6': 'claude-fable-5-2'`).
 *
 * The `[1m]` suffix is Claude Code's long-context (1M-token) variant syntax — a literal part of the
 * `--model` value, passed through verbatim (argv array, never a shell — the brackets cannot glob).
 * Only `claude-opus-4-8[1m]` and `claude-fable-5[1m]` are cataloged with it, kept so pinned
 * configs keep working; both are opt-in only (no preset, default, or ladder rung).
 *
 * `claude-sonnet-5-5` (Claude Code >= 2.1.284) stays for pinned configs with its rung to Opus 5.5.
 * Copilot serves the same model under the dotted id `claude-sonnet-5.5`.
 * `claude-sonnet-5` is NOT retired: it stays live (and is Claude Code's cybersecurity fallback
 * for Sonnet 5.5), keeps its own ladder rung to Opus 5.5, and pinned configs load unchanged.
 * `claude-sonnet-4-6` is kept too (still Active at Anthropic) so configs pinned to 4.6 keep
 * working. The 1M figures are recorded in the context-window tables against the bare ids.
 *
 * `claude-haiku-5-5` (Claude Code >= 2.1.293) succeeds Haiku 4.5: $0.10/$0.50 per MTok ($0.50/$2.50
 * for prompts over 100K tokens), natively 1M, all five effort levels, CLI default `medium`. `claude-haiku-4-5` (no effort dimension) stays for pinned configs.
 */
export const CLAUDE_MODELS = [
  'claude-haiku-4-5',
  'claude-haiku-5-5',
  'claude-sonnet-4-6',
  'claude-sonnet-5',
  'claude-sonnet-5-5',
  'claude-sonnet-5-6',
  'claude-opus-4-8',
  'claude-opus-4-8[1m]',
  'claude-opus-5',
  'claude-opus-5-5',
  'claude-opus-5-6',
  'claude-fable-5',
  'claude-fable-5[1m]',
  'claude-fable-5-1',
  'claude-fable-5-2',
] as const;

export type ClaudeModel = (typeof CLAUDE_MODELS)[number];

export const isClaudeModel = (s: string): s is ClaudeModel => (CLAUDE_MODELS as readonly string[]).includes(s);

const ALL_CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

/**
 * Effort levels each catalog model accepts on `--effort`. Haiku 4.5 has no effort dimension and
 * Sonnet 4.6 has no `xhigh`; every other catalog model takes all five. Total over `ClaudeModel`
 * so a new catalog id must be classified here.
 */
export const CLAUDE_MODEL_EFFORT_LEVELS: Readonly<Record<ClaudeModel, readonly string[]>> = {
  'claude-haiku-4-5': [],
  'claude-haiku-5-5': ALL_CLAUDE_EFFORTS,
  'claude-sonnet-4-6': ['low', 'medium', 'high', 'max'],
  'claude-sonnet-5': ALL_CLAUDE_EFFORTS,
  'claude-sonnet-5-5': ALL_CLAUDE_EFFORTS,
  'claude-sonnet-5-6': ALL_CLAUDE_EFFORTS,
  'claude-opus-4-8': ALL_CLAUDE_EFFORTS,
  'claude-opus-4-8[1m]': ALL_CLAUDE_EFFORTS,
  'claude-opus-5': ALL_CLAUDE_EFFORTS,
  'claude-opus-5-5': ALL_CLAUDE_EFFORTS,
  'claude-opus-5-6': ALL_CLAUDE_EFFORTS,
  'claude-fable-5': ALL_CLAUDE_EFFORTS,
  'claude-fable-5[1m]': ALL_CLAUDE_EFFORTS,
  'claude-fable-5-1': ALL_CLAUDE_EFFORTS,
  'claude-fable-5-2': ALL_CLAUDE_EFFORTS,
};
