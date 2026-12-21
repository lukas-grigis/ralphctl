import type { Command } from 'commander';
import { createDoctorFlow } from '@src/application/flows/doctor/flow.ts';
import type { DoctorReport, ProbeResult, ProbeStatus } from '@src/application/flows/doctor/ctx.ts';
import { commandExists } from '@src/integration/io/command-exists.ts';
import { runCommand } from '@src/integration/io/run-command.ts';
import { bootstrapApp } from '@src/application/bootstrap/bootstrap-app.ts';
import { fail } from '@src/application/ui/cli/report-cli-error.ts';
import { plural } from '@src/application/ui/shared/plural.ts';

/** Fixed-width tag prefixing each probe line — every value is 4 characters for column alignment. */
const PROBE_TAG: Readonly<Record<ProbeStatus, string>> = { pass: 'OK  ', warn: 'WARN', unknown: 'UNK ', fail: 'FAIL' };

const printProbe = (probe: ProbeResult): void => {
  const detail = probe.detail !== undefined ? ` — ${probe.detail}` : '';
  process.stdout.write(`${PROBE_TAG[probe.status]}  ${probe.label}${detail}\n`);
  if (probe.hint !== undefined && probe.status !== 'pass') {
    process.stdout.write(`      hint: ${probe.hint}\n`);
  }
};

/** GitHub / GitLab CLIs are only needed for pull requests, so their absence never counts against readiness. */
const OPTIONAL_PROBE_IDS: ReadonlySet<string> = new Set(['gh-installed', 'glab-installed']);

const verdictLine = (report: DoctorReport): string => {
  const failed = report.probes.filter((p) => p.status === 'fail');
  if (failed.length > 0) {
    const names = failed.map((p) => p.label).join(', ');
    return `Not ready: ${plural(failed.length, 'problem')} to fix (${names}).`;
  }
  const warned = report.probes.filter((p) => p.status === 'warn' && !OPTIONAL_PROBE_IDS.has(p.id)).length;
  const note = warned > 0 ? ` Check the ${plural(warned, 'warning')} above.` : '';
  return `Ready: run \`ralphctl\`.${note}`;
};

const doctorAction = async (): Promise<void> => {
  const { deps, storage } = await bootstrapApp();
  const flow = createDoctorFlow({
    projectRepo: deps.projectRepo,
    sprintRepo: deps.sprintRepo,
    sprintExecutionRepo: deps.sprintExecutionRepo,
    settingsRepo: deps.settingsRepo,
    commandExists,
    runCommand,
    nodeVersion: process.version,
  });
  const result = await flow.execute({
    input: { dataRoot: storage.dataRoot, configRoot: storage.configRoot },
  });
  if (!result.ok) {
    fail(result.error.error.message);
    return;
  }
  const report = result.value.ctx.output!;
  for (const probe of report.probes) printProbe(probe);
  process.stdout.write(`\n${verdictLine(report)}\n`);
  // Exit non-zero on hard failures (no AI CLI at all, repo unreachable).
  process.exitCode = report.hasFailures ? 1 : 0;
};

/**
 * Register the `doctor` CLI command (`ralphctl doctor`). Runs the TUI Doctor's probes and prints one line per probe;
 * exits 1 when any probe fails, so CI / health-check scripts can use it.
 */
export const registerDoctorCommand = (program: Command): void => {
  program.command('doctor').description('check that this machine is ready to run ralphctl').action(doctorAction);
};
