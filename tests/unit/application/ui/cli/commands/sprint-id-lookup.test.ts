import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFsSprintRepository } from '@src/integration/persistence/sprint/repository.ts';
import { makeDraftSprint } from '@tests/fixtures/domain.ts';
import { type CliHome, createCliHome, runCliCaptured } from '@tests/e2e/cli/_harness.ts';

describe('ralphctl sprint commands — slug or id prefix', () => {
  let cli: CliHome;

  beforeEach(async () => {
    cli = await createCliHome();
  });

  afterEach(async () => cli.cleanup());

  const save = async (...sprints: ReadonlyArray<ReturnType<typeof makeDraftSprint>>) => {
    const repo = createFsSprintRepository({ root: cli.paths.dataRoot });
    for (const sprint of sprints) await repo.save(sprint);
  };

  it('accepts the slug `sprint list` prints', async () => {
    const sprint = makeDraftSprint();
    await save(sprint);
    const result = await runCliCaptured(cli, ['sprint', 'show', String(sprint.slug)]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(String(sprint.id));
  });

  it('accepts a unique id prefix through --sprint', async () => {
    const sprint = makeDraftSprint();
    await save(sprint);
    const result = await runCliCaptured(cli, ['task', 'list', '--sprint', String(sprint.id).slice(0, 13)]);
    expect(result.exitCode).toBe(0);
  });

  it('lists the matches instead of guessing when a slug is taken twice', async () => {
    const first = makeDraftSprint();
    const second = { ...makeDraftSprint(), slug: first.slug };
    await save(first, second);
    const result = await runCliCaptured(cli, ['sprint', 'remove', String(first.slug), '--yes']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('invalid sprint id: ');
    expect(result.stderr).toContain(String(first.id));
    expect(result.stderr).toContain(String(second.id));
  });

  it('points at `sprint list` when nothing matches', async () => {
    const result = await runCliCaptured(cli, ['sprint', 'show', 'nope']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("invalid sprint id: no sprint matches 'nope'");
    expect(result.stderr).toContain('ralphctl sprint list');
  });
});
