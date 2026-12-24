/** Per-project integrity probes: repository paths and default branches. */

import type { Project } from '@src/domain/entity/project.ts';
import type { RunCommand } from '@src/integration/io/run-command.ts';
import { pathIsDirectory } from '@src/integration/io/fs.ts';
import type { ProbeResult } from '@src/application/flows/doctor/ctx.ts';
import { mkProbe } from '@src/application/flows/doctor/probe-helpers.ts';

export const probeProjectRepoPaths = async (projects: readonly Project[]): Promise<readonly ProbeResult[]> => {
  const out: ProbeResult[] = [];
  for (const project of projects) {
    const missing: string[] = [];
    for (const repo of project.repositories) {
      const r = await pathIsDirectory(String(repo.path));
      if (!r.ok || !r.value) missing.push(`${repo.slug} → ${String(repo.path)}`);
    }
    const id = `project-paths-${project.slug}`;
    const label = `Project '${project.slug}': repo paths resolve`;
    out.push(
      missing.length === 0
        ? mkProbe(id, label, 'pass', `${String(project.repositories.length)} repo(s) present`, 'integrity')
        : mkProbe(
            id,
            label,
            'fail',
            `missing: ${missing.join('; ')}`,
            'integrity',
            'remove the project, re-clone the repo, or update its path via the TUI'
          )
    );
  }
  return out;
};

export const probeProjectDefaultBranches = async (
  projects: readonly Project[],
  runCommand: RunCommand
): Promise<readonly ProbeResult[]> => {
  const out: ProbeResult[] = [];
  for (const project of projects) {
    for (const repo of project.repositories) {
      const id = `default-branch-${project.slug}-${repo.slug}`;
      const label = `${project.slug}/${repo.slug}: default branch`;
      const origin = await runCommand('git', ['-C', String(repo.path), 'remote', 'get-url', 'origin']);
      // Exit 2 is git's "no such remote"; a local-only repo has no default branch to discover.
      if (origin.code === 2) {
        out.push(mkProbe(id, label, 'pass', 'local repository, no remote', 'integrity'));
        continue;
      }
      const result = await runCommand('git', ['-C', String(repo.path), 'rev-parse', '--abbrev-ref', 'origin/HEAD']);
      const branch = result.stdout.trim();
      out.push(
        result.ok && branch.length > 0
          ? mkProbe(id, label, 'pass', branch, 'integrity')
          : mkProbe(
              id,
              label,
              'warn',
              'no resolvable origin/HEAD',
              'integrity',
              `run \`git -C ${String(repo.path)} remote set-head origin --auto\` to discover it`
            )
      );
    }
  }
  return out;
};
