import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSprintExecution, setExecutionBranch } from '@src/domain/entity/sprint-execution.ts';
import { createFsProjectRepository } from '@src/integration/persistence/project/repository.ts';
import { createFsTaskRepository } from '@src/integration/persistence/task/repository.ts';
import { createFsSprintRepository } from '@src/integration/persistence/sprint/repository.ts';
import { createFsSprintExecutionRepository } from '@src/integration/persistence/sprint-execution/repository.ts';
import { makeProject, makeRepository, makeReviewSprint, makeTodoTask, repositoryId } from '@tests/fixtures/domain.ts';
import { createOriginRepo, type OriginRepo } from '@tests/fixtures/origin-repo.ts';
import { type CliCapture, type CliHome, createCliHome, runCliCaptured } from '@tests/e2e/cli/_harness.ts';

describe('ralphctl create-pr', () => {
  let cli: CliHome;

  beforeEach(async () => {
    cli = await createCliHome();
  });

  afterEach(async () => cli.cleanup());

  it('--help lists all options with their short aliases and defaults', async () => {
    const result = await runCliCaptured(cli, ['create-pr', '--help']);
    // command description
    expect(result.stdout).toContain("open a PR for the sprint's branch and persist the URL");
    // optional sprint flag — rendered as [id] by commander (not required)
    expect(result.stdout).toContain('--sprint');
    // cwd override
    expect(result.stdout).toContain('--cwd');
    // base branch: whatever origin says, not a fixed name
    expect(result.stdout).toContain('--base');
    expect(result.stdout.replace(/\s+/g, ' ')).toContain("target branch (defaults to origin's default branch)");
    // draft flag
    expect(result.stdout).toContain('--draft');
    // title / body overrides
    expect(result.stdout).toContain('--title');
    expect(result.stdout).toContain('--body');
    // AI toggle
    expect(result.stdout).toContain('--no-ai');
  });

  it('exits 1 with "invalid sprint id" when --sprint is not a UUIDv7', async () => {
    const result = await runCliCaptured(cli, ['create-pr', '--sprint', 'not-a-uuid']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('invalid sprint id');
  });

  it('exits 1 with guidance when no sprint is pinned and --sprint is omitted', async () => {
    const result = await runCliCaptured(cli, ['create-pr']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('no sprint specified');
    expect(result.stderr).toContain('sprint set-current');
  });

  it('exits 1 with "--cwd: path must be absolute" when --cwd is a relative path', async () => {
    // The cwd check runs before sprint resolution, so no valid sprint id is needed here.
    const result = await runCliCaptured(cli, ['create-pr', '--cwd', 'relative/path']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('--cwd');
    expect(result.stderr).toContain('path must be absolute');
  });

  it.each([
    ['stayed on it', ''],
    ['was typed as it', 'develop'],
  ])('exits 1 without pushing to a trunk called develop when the sprint %s', async (_how, stored) => {
    const repo = await createOriginRepo('develop');
    try {
      repo.commit('ai work');
      const sprint = makeReviewSprint();
      await createFsSprintRepository({ root: cli.paths.dataRoot }).save(sprint);
      const saved = await createFsSprintExecutionRepository({ root: cli.paths.dataRoot }).save(
        setExecutionBranch(createSprintExecution({ sprintId: sprint.id }), stored)
      );
      expect(saved.ok).toBe(true);

      const argv = ['create-pr', '--sprint', String(sprint.id), '--cwd', String(repo.cwd), '--no-ai'];
      const result = await runCliCaptured(cli, argv);

      expect(repo.originLog('develop')).toEqual(['seed']);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('git switch -c');
    } finally {
      await repo.cleanup();
    }
  });

  describe.skipIf(process.platform === 'win32')('with a GitHub remote', () => {
    let repo: OriginRepo;
    let other: OriginRepo;
    let bin: string;

    beforeEach(async () => {
      repo = await createOriginRepo('develop');
      other = await createOriginRepo('develop');
      bin = await mkdtemp(join(tmpdir(), 'ralphctl-bin-'));
      await script('gh', `echo "$PWD $*" >> '${bin}/calls'\ncat > /dev/null\necho https://github.com/o/r/pull/1`);
      vi.stubEnv('PATH', `${bin}${delimiter}${process.env['PATH'] ?? ''}`);
      await onGitHub(repo);
      await onGitHub(other);
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      await repo.cleanup();
      await other.cleanup();
      await rm(bin, { recursive: true, force: true });
    });

    const script = async (name: string, body: string): Promise<string> => {
      const path = join(bin, name);
      await writeFile(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
      return path;
    };

    /** A github.com remote whose ssh lands on the local bare origin, so the platform is detected without a network. */
    const onGitHub = async (r: OriginRepo): Promise<void> => {
      const bare = r.git('remote', 'get-url', 'origin').trim();
      const ssh = await script(
        `ssh-${basename(dirname(bare))}`,
        `case "$2" in *receive-pack*) exec git receive-pack '${bare}';; *) exec git upload-pack '${bare}';; esac`
      );
      r.git('config', 'core.sshCommand', ssh);
      r.git('config', 'ssh.variant', 'simple');
      r.git('remote', 'set-url', 'origin', 'git@github.com:o/r.git');
      r.git('switch', '-q', '-c', 'feature/x');
      r.commit('ai work');
    };

    const seed = async (stored: string, touched: readonly OriginRepo[], known = [repo, other]): Promise<string> => {
      const entries = known.map((r, i) => ({
        r,
        entity: makeRepository({
          id: repositoryId(`01900000-0000-7000-8000-0000000000a${String(i)}`),
          slug: `repo-${String(i)}`,
          name: `repo-${String(i)}`,
          path: String(r.cwd),
        }),
      }));
      const project = makeProject({ repositories: entries.map((e) => e.entity) });
      const sprint = { ...makeReviewSprint(), projectId: project.id };
      const root = cli.paths.dataRoot;
      const saves = [
        await createFsProjectRepository({ root }).save(project),
        await createFsSprintRepository({ root }).save(sprint),
        await createFsSprintExecutionRepository({ root }).save(
          setExecutionBranch(createSprintExecution({ sprintId: sprint.id }), stored)
        ),
        await createFsTaskRepository({ root }).saveAll(
          sprint.id,
          entries.filter((e) => touched.includes(e.r)).map((e) => makeTodoTask({ repositoryId: e.entity.id }))
        ),
      ];
      expect(saves.every((s) => s.ok)).toBe(true);
      return String(sprint.id);
    };

    const createPr = (sprint: string, cwd: string, ...more: readonly string[]): Promise<CliCapture> =>
      runCliCaptured(cli, ['create-pr', '--sprint', sprint, '--cwd', cwd, '--no-ai', ...more]);

    const ghCalls = async (): Promise<string> => readFile(join(bin, 'calls'), 'utf8').catch(() => '');

    it('opens against the default branch of origin when --base is not given', async () => {
      const result = await createPr(await seed('feature/x', [repo]), String(repo.cwd));

      expect(result.stderr).toBe('');
      expect(result.stdout).toContain('opened PR https://github.com/o/r/pull/1');
      expect(await ghCalls()).toContain('--base develop --head feature/x');
    });

    it('lets --base win over the default branch', async () => {
      const result = await createPr(await seed('feature/x', [repo]), String(repo.cwd), '--base', 'release/2');

      expect(result.exitCode).toBe(0);
      expect(await ghCalls()).toContain('--base release/2 --head feature/x');
    });

    it.each([
      ['stayed on the current branch', ''],
      ['was typed as a base branch', 'develop'],
    ])('refuses a repository without tasks and names the right one when the sprint %s', async (_how, stored) => {
      const result = await createPr(await seed(stored, [repo]), String(other.cwd));

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(`None of this sprint's tasks are in ${String(other.cwd)}`);
      expect(result.stderr).toContain(`--cwd ${String(repo.cwd)}`);
      expect(other.originLog('feature/x')).toBeUndefined();
      expect(await ghCalls()).toBe('');
    });

    it('refuses a repository the project does not know', async () => {
      const result = await createPr(await seed('', [repo], [repo]), String(other.cwd));

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(`--cwd ${String(repo.cwd)}`);
      expect(other.originLog('feature/x')).toBeUndefined();
    });

    it('names every repository with tasks when there are several', async () => {
      const third = await createOriginRepo('develop');
      try {
        await onGitHub(third);
        const result = await createPr(await seed('', [repo, other], [repo, other, third]), String(third.cwd));

        expect(result.stderr).toContain(`--cwd ${String(repo.cwd)}`);
        expect(result.stderr).toContain(`--cwd ${String(other.cwd)}`);
      } finally {
        await third.cleanup();
      }
    });

    it.each(['a subfolder', 'a linked worktree'])('accepts %s of the right repository', async (kind) => {
      const sprint = await seed('', [repo]);
      const cwd = join(String(repo.cwd), kind === 'a subfolder' ? 'packages' : '../linked');
      if (kind === 'a subfolder') await mkdir(cwd);
      else repo.git('worktree', 'add', '-q', '-b', 'feature/linked', cwd);

      const result = await createPr(sprint, cwd);

      expect(result.stderr).toBe('');
      expect(result.exitCode).toBe(0);
    });
  });
});
