/**
 * The question about saving learnings, through the real launchers: asked at the end of a review or a
 * close, only when the project has learnings nobody saved yet, and answered No by default.
 */

import { promises as fs } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Result } from '@src/domain/result.ts';
import type { AiProvider } from '@src/domain/entity/settings.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import { AbortError } from '@src/domain/value/error/abort-error.ts';
import type { AskConfirmInput, InteractivePrompt } from '@src/business/interactive/prompt.ts';
import { DEFAULT_SETTINGS, defaultAiSettingsForProvider } from '@src/business/settings/defaults.ts';
import type * as DetectCliModule from '@src/integration/system/detect-cli.ts';
import { passthroughRunInTerminal } from '@src/integration/io/run-in-terminal.ts';
import { resolveWritableLearningsLedgerPath } from '@src/application/flows/_shared/memory/ledger-path.ts';
import { type LearningRecord, serializeLearningRecord } from '@src/application/flows/_shared/memory/learning-record.ts';
import { launchFlow } from '@src/application/ui/shared/launcher.ts';
import { loadAppStateSnapshot } from '@src/application/ui/shared/state-snapshot.ts';
import { makeProject, makeRepository, makeReviewSprint } from '@tests/fixtures/domain.ts';
import { createFakeProject, type FakeProject } from '@tests/helpers/fake-project.ts';
import { createRealFsApp, type RealFsApp } from '@tests/helpers/real-fs-app.ts';

vi.mock('@src/integration/system/detect-cli.ts', async () => {
  const actual = await vi.importActual<typeof DetectCliModule>('@src/integration/system/detect-cli.ts');
  return {
    ...actual,
    detectInstalledProviders: async (): Promise<ReadonlySet<AiProvider>> =>
      new Set(['claude-code', 'openai-codex']) as ReadonlySet<AiProvider>,
  };
});

const learning = (over: Partial<LearningRecord> = {}): LearningRecord => ({
  v: 1,
  id: 'id-1',
  kind: 'learning',
  text: 'run the linter before committing',
  repo: '/repos/app',
  repoName: 'app',
  taskKind: 'feature',
  sprintId: 'sprint-1',
  taskId: 'task-1',
  timestamp: '2026-05-29T10:00:00.000Z',
  promotedAt: null,
  ...over,
});

describe('offer to save learnings', () => {
  let app: RealFsApp;
  let repo: FakeProject;

  beforeEach(async () => {
    app = await createRealFsApp();
    repo = await createFakeProject({ seed: { 'a.txt': 'one\n' } });
  });

  afterEach(async () => {
    await app.cleanup();
    await repo.cleanup();
  });

  /** Run a flow to its end; the feedback box is submitted empty, `answer` replies to the learnings question. */
  const run = async (
    flow: 'review' | 'close-sprint',
    opts: {
      readonly ledger: readonly LearningRecord[];
      readonly answer?: Result<boolean, DomainError>;
      readonly mixedProviders?: boolean;
    }
  ): Promise<{
    readonly status: string;
    readonly sprintStatus: string;
    readonly asked: readonly AskConfirmInput[];
  }> => {
    const project = makeProject({ repositories: [makeRepository({ path: repo.path, name: 'shop-api' })] });
    const sprint = makeReviewSprint();
    expect((await app.deps.projectRepo.save(project)).ok).toBe(true);
    expect((await app.deps.sprintRepo.save(sprint)).ok).toBe(true);
    const ledger = await resolveWritableLearningsLedgerPath(app.paths.memoryRoot, String(project.id), project.slug);
    if (!ledger.ok) throw ledger.error;
    await fs.mkdir(dirname(String(ledger.value)), { recursive: true });
    await fs.writeFile(String(ledger.value), opts.ledger.map(serializeLearningRecord).join(''), 'utf8');

    const asked: AskConfirmInput[] = [];
    const interactive = {
      askConfirm: async (input: AskConfirmInput) => {
        if (input.message.startsWith('Close sprint')) return Result.ok(true);
        asked.push(input);
        return opts.answer ?? Result.ok(input.defaultValue ?? true);
      },
      askTextArea: async () => Result.ok(''),
    } as unknown as InteractivePrompt;

    const claudeOnly = defaultAiSettingsForProvider('claude-code');
    const settings = {
      ...DEFAULT_SETTINGS,
      ai:
        opts.mixedProviders === true
          ? { ...claudeOnly, createPr: defaultAiSettingsForProvider('openai-codex').createPr }
          : claudeOnly,
    };
    const deps = { ...app.deps, settings };
    const saved = await deps.settingsRepo.save(settings);
    if (!saved.ok) throw saved.error;
    const snapshot = await loadAppStateSnapshot(
      { projectRepo: deps.projectRepo, sprintRepo: deps.sprintRepo, taskRepo: deps.taskRepo },
      { projectId: project.id, sprintId: sprint.id }
    );
    const launched = await launchFlow(
      { app: deps, storage: app.paths, interactive, runInTerminal: passthroughRunInTerminal },
      flow,
      snapshot
    );
    if (!launched.ok) throw new Error(launched.reason);
    expect(asked).toHaveLength(0);
    await launched.runner.start();
    const after = await deps.sprintRepo.findById(sprint.id);
    return { status: launched.runner.status, sprintStatus: after.ok ? after.value.status : '?', asked };
  };

  describe.each(['review', 'close-sprint'] as const)('%s', (flow) => {
    it('names the file and the repository, and closes on the default No', async () => {
      const out = await run(flow, { ledger: [learning()] });

      expect(out.asked).toHaveLength(1);
      expect(out.asked[0]?.defaultValue).toBe(false);
      expect(out.asked[0]?.message).toContain('Save what the AI learned to CLAUDE.md in shop-api?');
      expect(out.asked[0]?.message).toContain('1 learning is not saved');
      expect(out).toMatchObject({ status: 'completed', sprintStatus: 'done' });
    });

    it('asks nothing when every learning is saved, declined, or only a decision', async () => {
      const out = await run(flow, {
        ledger: [
          learning({ id: 'saved', promotedAt: '2026-06-01T10:00:00.000Z' }),
          learning({ id: 'declined', retiredAt: '2026-06-01T10:00:00.000Z' }),
          learning({ id: 'decision', kind: 'decision' }),
        ],
      });

      expect(out.asked).toHaveLength(0);
      expect(out).toMatchObject({ status: 'completed', sprintStatus: 'done' });
    });

    it('leaves the sprint in review when the question is cancelled', async () => {
      const out = await run(flow, {
        ledger: [learning()],
        answer: Result.error(new AbortError({ elementName: 'prompt', reason: 'esc' })),
      });

      expect(out).toMatchObject({ status: 'aborted', sprintStatus: 'review' });
    });
  });

  it('names every file when the settings use more than one provider', async () => {
    const out = await run('review', { ledger: [learning(), learning({ id: 'id-2' })], mixedProviders: true });

    expect(out.asked[0]?.message).toContain('to CLAUDE.md and AGENTS.md in shop-api?');
    expect(out.asked[0]?.message).toContain('2 learnings are not saved');
  });
});
