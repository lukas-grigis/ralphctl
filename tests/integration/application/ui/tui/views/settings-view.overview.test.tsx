/**
 * Settings — the Overview tab, the preset marks and the focused row staying on screen.
 */

import { Box } from 'ink';
import { describe, expect, it, vi } from 'vitest';
import { Result } from '@src/domain/result.ts';
import type * as DetectCliModule from '@src/integration/system/detect-cli.ts';
import type { AiProvider, Settings } from '@src/domain/entity/settings.ts';
import { SettingsView } from '@src/application/ui/tui/views/settings-view.tsx';
import type { AppDeps } from '@src/application/bootstrap/wire.ts';
import { DEFAULT_SETTINGS } from '@src/business/settings/defaults.ts';
import { applyPreset } from '@src/business/settings/presets.ts';
import { DOWN, ENTER, RIGHT, tick } from '@tests/integration/application/ui/tui/_keys.ts';
import { waitForPredicate } from '@tests/integration/application/ui/tui/_wait.ts';
import { renderView } from '@tests/integration/application/ui/tui/_harness.tsx';

const detectRef = vi.hoisted(() => ({ installed: new Set<AiProvider>() }));

vi.mock('@src/integration/system/detect-cli.ts', async () => {
  const actual = await vi.importActual<typeof DetectCliModule>('@src/integration/system/detect-cli.ts');
  return {
    ...actual,
    detectInstalledProviders: async (): Promise<ReadonlySet<AiProvider>> => new Set(detectRef.installed),
  };
});

const depsFor = (settings: Settings): AppDeps =>
  ({
    settingsRepo: {
      path: '/tmp/test-settings.json',
      exists: async () => Result.ok(true),
      load: async () => Result.ok(settings),
      save: async () => Result.ok(undefined),
    },
  }) as unknown as AppDeps;

const mount = (settings: Settings, installed: readonly AiProvider[], rows?: number) => {
  detectRef.installed = new Set(installed);
  const view = <SettingsView />;
  return renderView(
    rows === undefined ? (
      view
    ) : (
      <Box height={rows} flexDirection="column">
        {view}
      </Box>
    ),
    { deps: depsFor(settings), initial: { id: 'settings' } }
  ).result;
};

type View = ReturnType<typeof mount>;

const frameOf = (result: View): string => result.lastFrame() ?? '';
const until = (result: View, text: string): Promise<void> => waitForPredicate(() => frameOf(result).includes(text));

const press = async (result: View, key: string, times: number): Promise<void> => {
  for (let i = 0; i < times; i += 1) {
    result.stdin.write(key);
    await tick(20);
  }
};

const ALL: readonly AiProvider[] = ['claude-code', 'github-copilot', 'openai-codex', 'opencode', 'xai-grok'];
const CLAUDE_ONLY = applyPreset('claude-only', DEFAULT_SETTINGS);
const HARNESS_TAB = 9;

describe('SettingsView — overview', () => {
  it('opens on each step with its AI tool and model, plus which tools were found', async () => {
    const result = mount(CLAUDE_ONLY, ['claude-code']);
    await until(result, 'Found:');
    const frame = frameOf(result);
    for (const step of ['Refine', 'Plan', 'Implement', 'Evaluate', 'Readiness', 'Ideate', 'Create PR']) {
      expect(frame).toContain(`${step}:`);
    }
    expect(frame).toContain(`claude-code · ${CLAUDE_ONLY.ai.plan.model}`);
    expect(frame).toMatch(/Found:\s+claude-code/);
    expect(frame).toMatch(/Not found:\s+github-copilot/);
    expect(frame).toContain('esc back');
    expect(frame).not.toContain('esc cancel');
  });

  it('flags a step whose tool was not found', async () => {
    const result = mount(CLAUDE_ONLY, ['openai-codex']);
    await until(result, 'Found:');
    expect(frameOf(result)).toContain('claude-code not found');
  });
});

describe('SettingsView — presets', () => {
  it('says what each group is for and marks the preset in use', async () => {
    const result = mount(CLAUDE_ONLY, ALL);
    await until(result, 'Found:');
    await press(result, RIGHT, 1);
    await until(result, '✓ in use');
    const frame = frameOf(result);
    expect(frame).toContain('In use: Claude only');
    expect(frame).toContain('Cheaper models');
    expect(frame.match(/✓ in use/g)).toHaveLength(1);
  });

  it("shows 'custom' when no preset matches", async () => {
    const custom: Settings = {
      ...CLAUDE_ONLY,
      ai: { ...CLAUDE_ONLY.ai, plan: { provider: 'claude-code', model: 'claude-pinned', effort: 'low' } },
    };
    const result = mount(custom, ALL);
    await until(result, 'Found:');
    await press(result, RIGHT, 1);
    await until(result, 'In use: custom');
    expect(frameOf(result)).not.toContain('✓ in use');
  });

  it('says which tool a preset is missing', async () => {
    const result = mount(CLAUDE_ONLY, ['claude-code']);
    await until(result, 'Found:');
    await press(result, RIGHT, 1);
    await until(result, 'codex not found');
  });

  it('lists the rows that change before applying', async () => {
    const result = mount(CLAUDE_ONLY, ALL);
    await until(result, 'Found:');
    await press(result, RIGHT, 1);
    await until(result, '✓ in use');
    result.stdin.write(ENTER);
    await until(result, 'Apply preset mixed?');
    const frame = frameOf(result);
    expect(frame).toContain('Refine: claude-code');
    expect(frame).toContain('→ openai-codex');
    expect(frame).not.toContain('This overwrites all AI rows');
  });
});

const focusedRow = (result: View, label: string): boolean =>
  frameOf(result)
    .split('\n')
    .some((line) => line.includes(label) && line.includes('▸'));

describe('SettingsView — focused row stays on screen', () => {
  it.each([24, 32])('follows the cursor down the Harness rows and back at %i rows', async (rows) => {
    const result = mount(DEFAULT_SETTINGS, ALL, rows);
    await until(result, 'Found:');
    await press(result, RIGHT, HARNESS_TAB);
    await until(result, 'Max turns');
    await press(result, DOWN, 10);
    expect(focusedRow(result, 'Escalation map')).toBe(true);
    await press(result, 'k', 10);
    expect(focusedRow(result, 'Max turns')).toBe(true);
  });

  it('keeps the ladder under the last Harness row within reach', async () => {
    const result = mount(DEFAULT_SETTINGS, ALL, 32);
    await until(result, 'Found:');
    await press(result, RIGHT, HARNESS_TAB);
    await until(result, 'Max turns');
    await press(result, DOWN, 10);
    const lines = frameOf(result).split('\n');
    expect(lines.some((line) => line.includes('claude-code: claude-opus-5 '))).toBe(true);
    expect(frameOf(result)).not.toContain('openai-codex:');
  });

  it('keeps the focused row visible after a save adds the result line', async () => {
    const result = mount(DEFAULT_SETTINGS, ALL, 24);
    await until(result, 'Found:');
    await press(result, RIGHT, HARNESS_TAB);
    await until(result, 'Max turns');
    await press(result, DOWN, 7);
    result.stdin.write(ENTER);
    await until(result, '↵ submit');
    result.stdin.write(ENTER);
    await until(result, 'Skip pre-verify = ');
    await tick(100);
    expect(focusedRow(result, 'Skip pre-verify:')).toBe(true);
  });

  it.each([24, 32])('follows the cursor to the last preset at %i rows', async (rows) => {
    const result = mount(DEFAULT_SETTINGS, ALL, rows);
    await until(result, 'Found:');
    await press(result, RIGHT, 1);
    await until(result, 'Apply: Mixed');
    await press(result, DOWN, 25);
    expect(focusedRow(result, 'Apply: Grok (frontier)')).toBe(true);
  });
});
