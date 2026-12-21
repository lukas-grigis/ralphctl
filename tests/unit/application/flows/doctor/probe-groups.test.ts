import { describe, expect, it } from 'vitest';
import { Result } from '@src/domain/result.ts';
import { DEFAULT_SETTINGS } from '@src/business/settings/defaults.ts';
import {
  probeAiProvidersGroup,
  probeRepositoriesAndIntegrityGroup,
} from '@src/application/flows/doctor/probe-groups.ts';
import type { DoctorDeps } from '@src/application/flows/doctor/deps.ts';
import { makeProject } from '@tests/fixtures/domain.ts';

const depsWithNothingInstalled = (): DoctorDeps =>
  ({
    settingsRepo: {
      async exists() {
        return Result.ok(true);
      },
      async load() {
        return Result.ok(DEFAULT_SETTINGS);
      },
    },
    commandExists: async () => false,
    runCommand: async () => ({ ok: true, code: 0, stdout: '', stderr: '' }),
  }) as unknown as DoctorDeps;

/** An opencode-configured plan row with every CLI installed; `opencode --version` answers `version`. */
const depsWithOpenCodeAt = (version: string, calls: string[] = []): DoctorDeps =>
  ({
    settingsRepo: {
      async exists() {
        return Result.ok(true);
      },
      async load() {
        return Result.ok({
          ...DEFAULT_SETTINGS,
          ai: { ...DEFAULT_SETTINGS.ai, plan: { provider: 'opencode', model: 'opencode/big-pickle' } },
        });
      },
    },
    commandExists: async () => true,
    runCommand: async (name: string, args: readonly string[]) => {
      calls.push(`${name} ${args.join(' ')}`);
      if (name === 'opencode' && args[0] === '--version')
        return { ok: true, code: 0, stdout: `${version}\n`, stderr: '' };
      return { ok: true, code: 0, stdout: '', stderr: '' };
    },
  }) as unknown as DoctorDeps;

describe('probeAiProvidersGroup — unsupported CLI major', () => {
  it('fails a configured OpenCode 2.x the launch check would refuse, and skips its auth probe', async () => {
    const calls: string[] = [];
    const probes = await probeAiProvidersGroup(depsWithOpenCodeAt('2.0.1', calls));

    const version = probes.find((p) => p.id === 'ai-opencode-version');
    expect(version?.status).toBe('fail');
    expect(version?.detail).toBe('opencode 2.0.1 is not supported — ralphctl needs opencode 1.x');
    expect(version?.hint).toMatch(/^install 1\.x with: brew install/);
    expect(probes.find((p) => p.id === 'ai-auth-opencode')).toBeUndefined();
    expect(calls.filter((c) => c.startsWith('opencode providers'))).toEqual([]);
  });

  it('adds no version row for a supported OpenCode, and still probes its auth', async () => {
    const probes = await probeAiProvidersGroup(depsWithOpenCodeAt('1.18.35'));

    expect(probes.find((p) => p.id === 'ai-opencode-version')).toBeUndefined();
    expect(probes.find((p) => p.id === 'ai-auth-opencode')).toBeDefined();
  });
});

describe('probeAiProvidersGroup — missing provider binaries', () => {
  it('warns when a provider that settings.ai references is not installed', async () => {
    const probes = await probeAiProvidersGroup(depsWithNothingInstalled());
    const configured = probes.find((p) => p.id === 'ai-claude-code');
    expect(configured?.status).toBe('warn');
    expect(configured?.hint).toContain('install');
  });

  it('passes (no nag) when an unreferenced provider is not installed', async () => {
    const probes = await probeAiProvidersGroup(depsWithNothingInstalled());
    const unused = probes.find((p) => p.id === 'ai-github-copilot');
    expect(unused?.status).toBe('pass');
    expect(unused?.detail).toBe('not installed — not used by settings');
    expect(unused?.hint).toBeUndefined();
  });
});

/** No settings file yet, with exactly `installed` binaries on PATH. */
const firstRunDeps = (installed: readonly string[]): DoctorDeps =>
  ({
    settingsRepo: {
      async exists() {
        return Result.ok(false);
      },
      async load() {
        return Result.ok(DEFAULT_SETTINGS);
      },
    },
    commandExists: async (name: string) => installed.includes(name),
    runCommand: async (_name: string, args: readonly string[]) => ({
      ok: true,
      code: 0,
      stdout: args[0] === 'auth' ? '{"loggedIn":true}' : '1.0.0',
      stderr: '',
    }),
  }) as unknown as DoctorDeps;

describe('probeAiProvidersGroup — no AI CLI', () => {
  it('fails once when no AI CLI is on PATH, settings file or not', async () => {
    for (const deps of [depsWithNothingInstalled(), firstRunDeps([])]) {
      const failed = (await probeAiProvidersGroup(deps)).filter((p) => p.status === 'fail');
      expect(failed.map((p) => p.id)).toEqual(['ai-cli-available']);
      expect(failed[0]?.hint).toContain('claude');
    }
  });

  it('on first run asks for none of the built-in default providers', async () => {
    const probes = await probeAiProvidersGroup(firstRunDeps(['claude']));

    expect(probes.filter((p) => p.status !== 'pass')).toEqual([]);
    expect(probes.find((p) => p.id === 'ai-openai-codex')?.detail).toBe('not installed');
    expect(probes.find((p) => p.id === 'ai-auth-claude-code')).toBeDefined();
  });
});

describe('default branch probe', () => {
  const depsWithOriginExit = (code: number): DoctorDeps =>
    ({
      projectRepo: { list: async () => Result.ok([makeProject({ displayName: 'Demo' })]) },
      sprintRepo: { list: async () => Result.ok([]) },
      runCommand: async (_name: string, args: readonly string[]) =>
        args.includes('get-url')
          ? { ok: code === 0, code, stdout: '', stderr: '' }
          : { ok: false, code: 128, stdout: '', stderr: '' },
    }) as unknown as DoctorDeps;
  const branchProbe = async (code: number) =>
    (await probeRepositoriesAndIntegrityGroup(depsWithOriginExit(code))).find((p) =>
      p.id.startsWith('default-branch-')
    );

  it('passes a repository that has no origin remote', async () => {
    const probe = await branchProbe(2);
    expect(probe).toMatchObject({ status: 'pass', detail: 'local repository, no remote' });
    expect(probe?.hint).toBeUndefined();
  });

  it('still warns when origin exists but its HEAD is unknown', async () => {
    const probe = await branchProbe(0);
    expect(probe?.status).toBe('warn');
    expect(probe?.hint).toContain('set-head origin --auto');
  });
});
