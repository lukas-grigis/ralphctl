/**
 * `ralphctl demo` — zero-setup entry point: seeds an isolated, marker-guarded sandbox with the mock project, then
 * launches the TUI on it. A directory without the `.ralphctl-demo` marker is never wiped.
 */

import type { Command } from 'commander';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { RALPHCTL_HOME_ENV } from '@src/application/bootstrap/storage-paths.ts';
import { DEMO_MARKER_FILENAME, type SeedDemoSummary, seedDemoWorkspace } from '@src/application/demo/seed.ts';
import { seedDemoSettings, type SeededDemoSettings } from '@src/application/demo/seed-settings.ts';
import { runCommand } from '@src/integration/io/run-command.ts';
import { createAtomicWriteFile } from '@src/integration/io/write-file-atomic.ts';
import { fail, okOrFail } from '@src/application/ui/cli/report-cli-error.ts';
import { prepareScriptedDemo } from '@src/application/demo/scripted-run.ts';
import type { ProviderSpawn } from '@src/integration/ai/providers/_engine/spawn.ts';

interface DemoOptions {
  readonly home?: string;
  readonly launch: boolean;
  /** Replay the canned transcript instead of spawning a real AI CLI — see `prepareScriptedDemo`. */
  readonly script?: boolean;
}

const DEFAULT_DEMO_HOME = join(tmpdir(), 'ralphctl-demo');

const pathExists = async (p: string): Promise<boolean> =>
  fs
    .access(p)
    .then(() => true)
    .catch(() => false);

/** Refuses to touch a directory that exists but wasn't created by this command (no marker file). */
const prepareSandbox = async (homeDirStr: string): Promise<string | undefined> => {
  if (!(await pathExists(homeDirStr))) return undefined;
  const entries = await fs.readdir(homeDirStr).catch(() => undefined);
  if (entries?.length === 0) return undefined;
  const hasMarker = await pathExists(join(homeDirStr, DEMO_MARKER_FILENAME));
  if (!hasMarker) {
    return (
      `${homeDirStr} already exists and was not created by 'ralphctl demo' ` +
      `(no ${DEMO_MARKER_FILENAME} marker) — refusing to wipe it. Pass --home <dir> to pick an ` +
      'empty or demo-owned directory instead.'
    );
  }
  await fs.rm(homeDirStr, { recursive: true, force: true });
  return undefined;
};

const printSummary = (summary: SeedDemoSummary, homeDirStr: string, settingsLine?: string): void => {
  const line = '─'.repeat(60);
  process.stdout.write(
    [
      '',
      line,
      '  Demo workspace seeded ✓',
      line,
      `  home    : ${homeDirStr}`,
      `  repo    : ${String(summary.repoDir)}  (git-initialised, python3 hello.py)`,
      `  project : ${summary.projectName}`,
      ...(settingsLine === undefined ? [] : [`  ai      : ${settingsLine}`]),
      '',
      '  Sprints:',
      ...summary.sprints.map((s) => `    • "${s.name}"  ${s.state}`),
      line,
      '',
    ].join('\n')
  );
};

/** What the summary says about the seeded AI section — names the preset and why it was chosen. */
const describeSeededSettings = (seeded: SeededDemoSettings): string =>
  seeded.noCliDetected
    ? `${seeded.preset} preset (no AI CLI on PATH — placeholder; install one and run doctor)`
    : `${seeded.preset} preset (from the AI CLIs detected on PATH)`;

const demoAction = async (opts: DemoOptions): Promise<void> => {
  const homeDirStr = opts.home ?? DEFAULT_DEMO_HOME;
  const homeDir = AbsolutePath.parse(homeDirStr);
  if (!homeDir.ok) {
    fail(`--home must be an absolute path: ${homeDirStr}`);
    return;
  }

  const refusal = await prepareSandbox(homeDirStr);
  if (refusal !== undefined) {
    fail(refusal);
    return;
  }

  const seeded = await seedDemoWorkspace(
    { runCommand, writeFile: createAtomicWriteFile() },
    { homeDir: homeDir.value, token: randomUUID().slice(0, 8) }
  );
  if (!okOrFail(seeded, 'seeding failed: ')) return;

  const seededSettings = await seedDemoSettings({ homeDir: homeDir.value });
  if (!okOrFail(seededSettings, 'settings seeding failed: ')) return;

  // Scripted mode rewrites the settings this just wrote (claude-only rows, escalation rungs off) and repoints the
  // seeded verify script / acceptance criterion at portable node one-liners.
  let providerSpawn: ProviderSpawn | undefined;
  if (opts.script === true) {
    const scripted = await prepareScriptedDemo({ homeDir: homeDir.value });
    if (!okOrFail(scripted, 'scripted demo setup failed: ')) return;
    providerSpawn = scripted.value.providerSpawn;
  }

  // Scripted mode narrates its own claude-code pin below, so the detection-derived line would
  // only contradict it.
  printSummary(
    seeded.value,
    homeDirStr,
    opts.script === true ? undefined : describeSeededSettings(seededSettings.value)
  );
  if (opts.script === true) {
    process.stdout.write(
      '  Scripted mode: every AI row is pinned to claude-code and replays a canned two-round\n' +
        '  generator → evaluator transcript. No provider CLI is spawned; the verify script and\n' +
        '  acceptance criterion are rewritten to portable node one-liners.\n' +
        '  The transcript covers the Implement flow — the "ready to implement" sprint is the one\n' +
        '  to launch. Interactive flows (refine / plan / ideate) still need a real, authenticated\n' +
        '  provider CLI, in demo mode too.\n\n'
    );
  }

  if (!opts.launch) {
    // The replay lives only in the `demo --script` process: a plain `ralphctl` here would start the real CLI.
    const command =
      opts.script === true ? `ralphctl demo --script --home ${homeDirStr}` : `RALPHCTL_HOME=${homeDirStr} ralphctl`;
    process.stdout.write(`Launch it with:\n\n  ${command}\n\n`);
    return;
  }

  process.stdout.write(
    opts.script === true
      ? 'Launching the TUI against the sandbox with the scripted transcript…\n\n'
      : 'Launching the TUI against the sandbox…\n\n'
  );
  // `resolveStoragePaths()` (inside `launchTui`) reads `RALPHCTL_HOME` per call — setting the
  // env var here is enough to redirect the launch, no child process needed.
  process.env[RALPHCTL_HOME_ENV] = homeDirStr;
  // Lazy for the same reason as `cli.ts`: Ink stays off every other command's startup path.
  const { launchTui } = await import('@src/application/ui/tui/launch.ts');
  await launchTui({ ...(providerSpawn !== undefined ? { providerSpawn } : {}) });
};

/**
 * Register the `demo` CLI command: `ralphctl demo [--no-launch] [--home <dir>] [--script]`.
 */
export const registerDemoCommand = (program: Command): void => {
  program
    .command('demo')
    .description('seed a throwaway sandbox project and launch the TUI against it — zero setup required')
    .option('--home <dir>', 'sandbox directory (default: a fixed path under the OS tmp dir)')
    .option('--no-launch', 'seed only — print the launch command instead of opening the TUI')
    .option('--script', 'replay a canned generator/evaluator transcript instead of spawning a real AI CLI')
    .action(demoAction);
};
