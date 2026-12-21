import { promises as fs } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { ParseError } from '@src/domain/value/error/parse-error.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import { CURRENT_SCHEMA_VERSION, type Settings, SettingsSchema } from '@src/domain/entity/settings.ts';
import { DEFAULT_SETTINGS } from '@src/business/settings/defaults.ts';
import { createJsonSettingsRepository } from '@src/integration/persistence/settings/json-settings-repository.ts';

const SETTINGS_FILE_NAME = 'settings.json';

describe('Settings defaults + schema', () => {
  it('DEFAULT_SETTINGS passes its own schema', () => {
    expect(SettingsSchema.safeParse(DEFAULT_SETTINGS).success).toBe(true);
  });

  it('rejects out-of-range maxTurns', () => {
    const bad = { ...DEFAULT_SETTINGS, harness: { ...DEFAULT_SETTINGS.harness, maxTurns: 11 } };
    expect(SettingsSchema.safeParse(bad).success).toBe(false);
  });

  it('rejects unknown ai provider on a per-flow row', () => {
    const bad = {
      ...DEFAULT_SETTINGS,
      ai: { ...DEFAULT_SETTINGS.ai, refine: { provider: 'gemini', model: 'whatever' } },
    };
    expect(SettingsSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an effort value outside the row provider's native vocabulary", () => {
    // Codex does not expose `none` (a Copilot-only opt-out level); setting it on a codex row
    // must fail at parse time.
    const bad = {
      ...DEFAULT_SETTINGS,
      ai: {
        ...DEFAULT_SETTINGS.ai,
        implement: {
          generator: { provider: 'openai-codex' as const, model: 'gpt-5.5', effort: 'none' },
          evaluator: { provider: 'openai-codex' as const, model: 'gpt-5.5' },
        },
      },
    };
    expect(SettingsSchema.safeParse(bad).success).toBe(false);
  });

  it('accepts a custom model string on a row (non-empty trimmed)', () => {
    const good = {
      ...DEFAULT_SETTINGS,
      ai: {
        ...DEFAULT_SETTINGS.ai,
        plan: { provider: 'claude-code' as const, model: 'my-pinned-experimental-model' },
      },
    };
    expect(SettingsSchema.safeParse(good).success).toBe(true);
  });

  it('rejects an empty/whitespace-only custom model string', () => {
    const bad = {
      ...DEFAULT_SETTINGS,
      ai: { ...DEFAULT_SETTINGS.ai, plan: { provider: 'claude-code' as const, model: '   ' } },
    };
    expect(SettingsSchema.safeParse(bad).success).toBe(false);
  });

  it('rejects maxParallelTasks of 0', () => {
    const bad = { ...DEFAULT_SETTINGS, concurrency: { maxParallelTasks: 0 } };
    expect(SettingsSchema.safeParse(bad).success).toBe(false);
  });
});

describe('JsonSettingsRepository', () => {
  let configRoot: AbsolutePath;
  let cleanup: () => Promise<void>;

  beforeEach(async () => {
    const raw = await fs.mkdtemp(join(tmpdir(), 'ralphctl-settings-'));
    const resolved = await realpath(raw);
    const parsed = AbsolutePath.parse(resolved);
    if (!parsed.ok) throw new Error('tmp dir not absolute');
    configRoot = parsed.value;
    cleanup = async () => {
      await fs.rm(resolved, { recursive: true, force: true });
    };
  });

  afterEach(async () => cleanup());

  it('returns DEFAULT_SETTINGS when no file exists yet', async () => {
    const repo = createJsonSettingsRepository({ configRoot });
    const result = await repo.load();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual(DEFAULT_SETTINGS);
  });

  it('round-trips a Codex profile: save then load yields the same Settings', async () => {
    const codex: Settings = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      ai: {
        refine: { provider: 'openai-codex', model: 'gpt-5.6-terra' },
        plan: { provider: 'openai-codex', model: 'gpt-6-sol' },
        implement: {
          generator: { provider: 'openai-codex', model: 'gpt-5.6-sol' },
          evaluator: { provider: 'openai-codex', model: 'gpt-5.6-sol' },
        },
        readiness: { provider: 'openai-codex', model: 'gpt-6-luna' },
        ideate: { provider: 'openai-codex', model: 'gpt-6-luna' },
        createPr: { provider: 'openai-codex', model: 'gpt-6-luna' },
      },
      harness: {
        maxTurns: 5,
        maxAttempts: 3,
        rateLimitRetries: 2,
        idleWatchdogMs: 300_000,
        plateauThreshold: 2,
        correctiveRetries: 2,
        escalateOnPlateau: false,
        escalationMap: {},
        skipPreVerifyOnFreshSetup: false,
      },
      logging: { level: 'info' },
      concurrency: { maxParallelTasks: 1 },
      ui: { notifications: { enabled: true } },
    };
    const repo = createJsonSettingsRepository({ configRoot });
    expect((await repo.save(codex)).ok).toBe(true);
    const loaded = await repo.load();
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.value).toEqual(codex);
  });

  it('round-trips a mixed-provider profile: per-flow rows persist independently', async () => {
    const custom: Settings = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      ai: {
        effort: 'high',
        refine: { provider: 'github-copilot', model: 'gpt-5.6-luna' },
        plan: { provider: 'github-copilot', model: 'gpt-5.6-sol', effort: 'xhigh' },
        implement: {
          generator: { provider: 'claude-code', model: 'claude-opus-4-8', effort: 'max' },
          evaluator: { provider: 'openai-codex', model: 'gpt-5.6-sol', effort: 'high' },
        },
        readiness: { provider: 'openai-codex', model: 'gpt-6-luna' },
        ideate: { provider: 'github-copilot', model: 'gpt-5.6-luna' },
        createPr: { provider: 'github-copilot', model: 'gpt-5.6-luna' },
      },
      harness: {
        maxTurns: 8,
        maxAttempts: 5,
        rateLimitRetries: 5,
        idleWatchdogMs: 600_000,
        plateauThreshold: 3,
        correctiveRetries: 2,
        escalateOnPlateau: true,
        escalationMap: { 'claude-sonnet-4-6': 'claude-opus-4-8' },
        skipPreVerifyOnFreshSetup: false,
      },
      logging: { level: 'debug' },
      concurrency: { maxParallelTasks: 4 },
      ui: { notifications: { enabled: false } },
    };
    const repo = createJsonSettingsRepository({ configRoot });
    const saved = await repo.save(custom);
    expect(saved.ok).toBe(true);

    const loaded = await repo.load();
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.value).toEqual(custom);
  });

  it('loads a legacy settings.json that still carries the removed scm section, dropping it', async () => {
    const path = join(String(configRoot), SETTINGS_FILE_NAME);
    await fs.writeFile(path, JSON.stringify({ ...DEFAULT_SETTINGS, scm: { postRefinementComment: true } }));

    const loaded = await createJsonSettingsRepository({ configRoot }).load();

    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.value).not.toHaveProperty('scm');
  });

  it('save refuses to write malformed Settings', async () => {
    const bad = { ...DEFAULT_SETTINGS, harness: { ...DEFAULT_SETTINGS.harness, maxTurns: 99 } } as Settings;
    const repo = createJsonSettingsRepository({ configRoot });
    const result = await repo.save(bad);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBeInstanceOf(ParseError);

    const path = join(String(configRoot), SETTINGS_FILE_NAME);
    await expect(fs.stat(path)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('load surfaces invalid JSON as StorageError(parse)', async () => {
    const path = join(String(configRoot), SETTINGS_FILE_NAME);
    await fs.writeFile(path, '{ "broken":');

    const repo = createJsonSettingsRepository({ configRoot });
    const result = await repo.load();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(StorageError);
      expect((result.error as StorageError).subCode).toBe('parse');
      expect((result.error as StorageError).hint).toMatch(/fix or delete settings\.json/);
    }
  });

  it('load surfaces schema-violating JSON as ParseError(schema-mismatch)', async () => {
    const path = join(String(configRoot), SETTINGS_FILE_NAME);
    await fs.writeFile(
      path,
      JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION, ai: { refine: { provider: 'unknown', model: 'x' } } })
    );

    const repo = createJsonSettingsRepository({ configRoot });
    const result = await repo.load();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(ParseError);
      expect((result.error as ParseError).subCode).toBe('schema-mismatch');
      // The read-path error carries an actionable re-run hint — the CLI prints `.hint` after the
      // message, so a user with a corrupt settings file is told how to recover.
      expect((result.error as ParseError).hint).toMatch(/settings\.json/);
    }
  });

  it('save lands valid JSON with trailing newline', async () => {
    const repo = createJsonSettingsRepository({ configRoot });
    await repo.save(DEFAULT_SETTINGS);
    const path = join(String(configRoot), SETTINGS_FILE_NAME);
    const raw = await fs.readFile(path, 'utf8');
    expect(JSON.parse(raw)).toEqual(DEFAULT_SETTINGS);
    expect(raw.endsWith('\n')).toBe(true);
  });

  it('load migrates a legacy v1 file (single ai.provider + ai.models) to v2 transparently', async () => {
    const path = join(String(configRoot), SETTINGS_FILE_NAME);
    const legacyV1 = {
      schemaVersion: 1,
      ai: {
        provider: 'claude-code',
        models: {
          refine: 'claude-sonnet-4-6',
          plan: 'claude-opus-4-8',
          implement: 'claude-opus-4-8',
          readiness: 'claude-sonnet-4-6',
          ideate: 'claude-opus-4-8',
        },
      },
      harness: { maxTurns: 5, maxAttempts: 3, rateLimitRetries: 3, plateauThreshold: 2 },
      logging: { level: 'info' },
      concurrency: { maxParallelTasks: 1 },
      ui: { notifications: { enabled: true } },
    };
    await fs.writeFile(path, `${JSON.stringify(legacyV1, null, 2)}\n`);

    const repo = createJsonSettingsRepository({ configRoot });
    const loaded = await repo.load();
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.value.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(loaded.value.ai.refine.provider).toBe('claude-code');
      // v1 → v2 migration emits a flat implement row; the silent inline promotion at parse
      // time then nests it as { generator, evaluator } with both roles equal.
      expect(loaded.value.ai.implement.generator.provider).toBe('claude-code');
      expect(loaded.value.ai.implement.evaluator.provider).toBe('claude-code');
    }
  });

  it('load silently promotes a v0.7.0-style flat implement row to {generator, evaluator}', async () => {
    const path = join(String(configRoot), SETTINGS_FILE_NAME);
    const legacyFlat = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      ai: {
        refine: { provider: 'claude-code', model: 'claude-sonnet-4-6' },
        plan: { provider: 'claude-code', model: 'claude-opus-4-8' },
        implement: { provider: 'claude-code', model: 'claude-opus-4-8' },
        readiness: { provider: 'claude-code', model: 'claude-sonnet-4-6' },
        ideate: { provider: 'claude-code', model: 'claude-opus-4-8' },
      },
      harness: { maxTurns: 5, maxAttempts: 3, rateLimitRetries: 3, plateauThreshold: 2 },
      logging: { level: 'info' },
      concurrency: { maxParallelTasks: 1 },
      ui: { notifications: { enabled: true } },
    };
    await fs.writeFile(path, `${JSON.stringify(legacyFlat, null, 2)}\n`);

    const repo = createJsonSettingsRepository({ configRoot });
    const loaded = await repo.load();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    // schemaVersion stays at v2 — the silent inline promotion does NOT bump the persisted
    // version (there is no v2 → v3 migration; the implement-shape change is non-breaking
    // backwards-compatible at the schema layer).
    expect(loaded.value.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    const expectedRow = { provider: 'claude-code', model: 'claude-opus-4-8' };
    expect(loaded.value.ai.implement).toEqual({ generator: expectedRow, evaluator: expectedRow });

    // The file on disk is unchanged — no migration applied, no rewrite triggered. A
    // subsequent save() (e.g. via apply-key) will normalise it; the load path itself is
    // pure read-promote.
    const raw = await fs.readFile(path, 'utf8');
    const onDisk = JSON.parse(raw) as { readonly ai: { readonly implement: unknown } };
    expect(onDisk.ai.implement).toEqual({ provider: 'claude-code', model: 'claude-opus-4-8' });
  });

  it('load silently seeds a missing ai.createPr row from ai.refine (no schemaVersion bump)', async () => {
    const path = join(String(configRoot), SETTINGS_FILE_NAME);
    // ≤ 0.8.x file shape — every row present except `createPr`, plus the already-promoted
    // nested implement form. Loading must succeed (the new required row is filled in from
    // refine) without touching schemaVersion or the on-disk file.
    const legacyMissingCreatePr = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      ai: {
        refine: { provider: 'claude-code', model: 'claude-sonnet-4-6' },
        plan: { provider: 'claude-code', model: 'claude-opus-4-8' },
        implement: {
          generator: { provider: 'claude-code', model: 'claude-opus-4-8' },
          evaluator: { provider: 'claude-code', model: 'claude-opus-4-8' },
        },
        readiness: { provider: 'claude-code', model: 'claude-sonnet-4-6' },
        ideate: { provider: 'claude-code', model: 'claude-opus-4-8' },
      },
      harness: { maxTurns: 5, maxAttempts: 3, rateLimitRetries: 3, plateauThreshold: 2 },
      logging: { level: 'info' },
      concurrency: { maxParallelTasks: 1 },
      ui: { notifications: { enabled: true } },
    };
    await fs.writeFile(path, `${JSON.stringify(legacyMissingCreatePr, null, 2)}\n`);

    const repo = createJsonSettingsRepository({ configRoot });
    const loaded = await repo.load();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.value.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    // createPr ends up as a shallow copy of refine — same provider + model, no effort.
    expect(loaded.value.ai.createPr).toEqual({ provider: 'claude-code', model: 'claude-sonnet-4-6' });
    // Refine itself is untouched.
    expect(loaded.value.ai.refine).toEqual({ provider: 'claude-code', model: 'claude-sonnet-4-6' });

    // The load path is pure read-seed — no rewrite triggered. The on-disk file still has
    // no createPr; a subsequent save() will normalise it.
    const raw = await fs.readFile(path, 'utf8');
    const onDisk = JSON.parse(raw) as { readonly ai: Record<string, unknown> };
    expect(onDisk.ai['createPr']).toBeUndefined();
  });

  // Copilot catalog retirements (2026-08-18 reconciliation, 2026-09-01 and 2026-10-02 deprecations). A settings
  // file pinned to any of them predates the change, so `load()` must silently land the user on the
  // live successor rather than on a slug the adapter rejects at spawn.
  it.each([
    ['gemini-3.1-pro-preview', 'gemini-4-hydrogen'],
    ['raptor-mini-preview', 'mai-code-2-flash'],
    ['claude-haiku-4.5', 'claude-haiku-5.5'],
    ['gemini-2.5-pro', 'gemini-4-hydrogen'],
    ['gemini-3-flash', 'gemini-4-hydrogen'],
    ['claude-opus-4.7', 'claude-opus-5.5'],
    ['claude-sonnet-4.6', 'claude-sonnet-5'],
    ['claude-opus-4.6', 'claude-opus-5.5'],
  ])('load remaps a persisted copilot row pinned to the retired %s onto %s', async (retired, successor) => {
    const path = join(String(configRoot), SETTINGS_FILE_NAME);
    const pinned = {
      ...DEFAULT_SETTINGS,
      ai: {
        ...DEFAULT_SETTINGS.ai,
        plan: { provider: 'github-copilot', model: retired },
      },
    };
    await fs.writeFile(path, `${JSON.stringify(pinned, null, 2)}\n`);

    const repo = createJsonSettingsRepository({ configRoot });
    const loaded = await repo.load();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.value.ai.plan).toEqual({ provider: 'github-copilot', model: successor });
    // Silent remap — no schemaVersion bump, and the on-disk file is untouched until the next save.
    expect(loaded.value.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    const onDisk = JSON.parse(await fs.readFile(path, 'utf8')) as { readonly ai: Record<string, unknown> };
    expect(onDisk.ai['plan']).toEqual({ provider: 'github-copilot', model: retired });
  });

  // Codex `gpt-5.5` retired 2026-10-14 and the Copilot batch on 2026-10-19. One file pinning every
  // affected row shape (flat + both implement roles, two providers) loads onto the named successors.
  it('load remaps rows pinned to the October 2026 Codex and Copilot retirements onto their successors', async () => {
    const path = join(String(configRoot), SETTINGS_FILE_NAME);
    const pinned = {
      ...DEFAULT_SETTINGS,
      ai: {
        ...DEFAULT_SETTINGS.ai,
        refine: { provider: 'github-copilot', model: 'gpt-5-mini', effort: 'low' },
        plan: { provider: 'github-copilot', model: 'gpt-5.4', effort: 'xhigh' },
        readiness: { provider: 'github-copilot', model: 'gemini-3.7-flash' },
        ideate: { provider: 'github-copilot', model: 'grok-4.5' },
        implement: {
          generator: { provider: 'openai-codex', model: 'gpt-5.5', effort: 'xhigh' },
          evaluator: { provider: 'github-copilot', model: 'gpt-5.5', effort: 'high' },
        },
      },
    };
    await fs.writeFile(path, `${JSON.stringify(pinned, null, 2)}\n`);

    const repo = createJsonSettingsRepository({ configRoot });
    const loaded = await repo.load();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.value.ai.refine).toEqual({ provider: 'github-copilot', model: 'gpt-5.6-luna', effort: 'low' });
    expect(loaded.value.ai.plan).toEqual({ provider: 'github-copilot', model: 'gpt-5.6-sol', effort: 'xhigh' });
    expect(loaded.value.ai.readiness).toEqual({ provider: 'github-copilot', model: 'gemini-4-hydrogen' });
    expect(loaded.value.ai.ideate).toEqual({ provider: 'github-copilot', model: 'grok-4.7' });
    expect(loaded.value.ai.implement.generator).toEqual({
      provider: 'openai-codex',
      model: 'gpt-6.1-sol',
      effort: 'xhigh',
    });
    expect(loaded.value.ai.implement.evaluator).toEqual({
      provider: 'github-copilot',
      model: 'gpt-5.6-sol',
      effort: 'high',
    });
    // Read-time only — the on-disk file keeps the retired ids until the next save.
    const onDisk = JSON.parse(await fs.readFile(path, 'utf8')) as { readonly ai: Record<string, unknown> };
    expect(onDisk.ai['plan']).toEqual({ provider: 'github-copilot', model: 'gpt-5.4', effort: 'xhigh' });
  });

  // Sonnet 5 stays live on Claude Code after the presets moved past it — a row pinned to it,
  // and an escalation rung naming it, must load exactly as written (no retired-id remap).
  it('load leaves a persisted claude-code row pinned to claude-sonnet-5 unchanged', async () => {
    const path = join(String(configRoot), SETTINGS_FILE_NAME);
    const pinned = {
      ...DEFAULT_SETTINGS,
      ai: {
        ...DEFAULT_SETTINGS.ai,
        plan: { provider: 'claude-code', model: 'claude-sonnet-5', effort: 'high' },
      },
      harness: { ...DEFAULT_SETTINGS.harness, escalationMap: { 'claude-haiku-4-5': 'claude-sonnet-5' } },
    };
    await fs.writeFile(path, `${JSON.stringify(pinned, null, 2)}\n`);

    const repo = createJsonSettingsRepository({ configRoot });
    const loaded = await repo.load();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.value.ai.plan).toEqual({ provider: 'claude-code', model: 'claude-sonnet-5', effort: 'high' });
    expect(loaded.value.harness.escalationMap).toEqual({ 'claude-haiku-4-5': 'claude-sonnet-5' });
  });

  it('load silently strips a legacy settings.developer section (removed in 4bd412aa)', async () => {
    const path = join(String(configRoot), SETTINGS_FILE_NAME);
    // Every shipped user's settings.json still carries this section from before
    // `settings.developer` (and its one flag, `showEvaluatorFailureUI`) was removed wholesale —
    // the schema strips unknown keys by default, so load must succeed rather than reject the file.
    const legacyWithDeveloper = {
      ...DEFAULT_SETTINGS,
      developer: { showEvaluatorFailureUI: true },
    };
    await fs.writeFile(path, `${JSON.stringify(legacyWithDeveloper, null, 2)}\n`);

    const repo = createJsonSettingsRepository({ configRoot });
    const loaded = await repo.load();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.value).not.toHaveProperty('developer');

    // A subsequent save() must not resurrect the stripped key on disk.
    const saved = await repo.save(loaded.value);
    expect(saved.ok).toBe(true);
    const onDisk = JSON.parse(await fs.readFile(path, 'utf8')) as Record<string, unknown>;
    expect(onDisk).not.toHaveProperty('developer');
  });

  it('load rejects a settings file from a newer ralphctl version', async () => {
    const path = join(String(configRoot), SETTINGS_FILE_NAME);
    const future = { ...DEFAULT_SETTINGS, schemaVersion: CURRENT_SCHEMA_VERSION + 1 };
    await fs.writeFile(path, `${JSON.stringify(future, null, 2)}\n`);

    const repo = createJsonSettingsRepository({ configRoot });
    const loaded = await repo.load();
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) {
      expect(loaded.error).toBeInstanceOf(ParseError);
      expect(loaded.error.message).toContain('newer ralphctl');
      // Future-version files get an upgrade-or-reset hint surfaced through the CLI.
      expect((loaded.error as ParseError).hint).toMatch(/upgrade ralphctl/);
    }
  });
});
