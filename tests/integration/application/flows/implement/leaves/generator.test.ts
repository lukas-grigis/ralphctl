import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Result } from '@src/domain/result.ts';
import {
  recordRunningAttemptCritique,
  recordRunningAttemptWarning,
  startNextAttempt,
} from '@src/domain/entity/task-attempts.ts';
import { InvalidStateError } from '@src/domain/value/error/invalid-state-error.ts';
import { ProcessCrashError } from '@src/domain/value/error/process-crash-error.ts';
import type { AppEvent, TaskRoundStartedEvent } from '@src/business/observability/events.ts';
import { createInMemoryEventBus } from '@src/integration/observability/in-memory-event-bus.ts';
import { createFakeAiProvider } from '@tests/fixtures/fake-ai-provider.ts';
import { createFsTemplateLoader, defaultTemplatesDir } from '@src/integration/ai/prompts/_engine/fs-template-loader.ts';
import { createEventBusLogger } from '@src/business/observability/event-bus-logger.ts';
import { createPublishSignal } from '@src/application/flows/_shared/publish-signal.ts';
import { IsoTimestamp } from '@src/domain/value/iso-timestamp.ts';
import {
  absolutePath,
  FIXED_LATER,
  FIXED_LATEST,
  FIXED_NOW,
  makeInProgressTaskWithRunningAttempt,
  makeTodoTask,
} from '@tests/fixtures/domain.ts';
import { markTaskBlocked, unblockTask } from '@src/domain/entity/task-lifecycle.ts';
import { stampPriorWorkOutcome, withQuarantinedDiff } from '@src/domain/entity/task-prior-work.ts';
import {
  failCurrentAttempt,
  recordTaskEffortEscalation,
  recordTaskEscalation,
} from '@src/domain/entity/task-settle.ts';
import { escalationBannerId } from '@src/business/task/escalation-policy.ts';
import { noopLogger } from '@tests/fixtures/noop-logger.ts';
import { makeTmpRoot } from '@tests/fixtures/tmp-root.ts';
import { emptySkillSource } from '@tests/fixtures/skills-fakes.ts';
import type { ImplementCtx } from '@src/application/flows/implement/ctx.ts';
import type { SkillSource } from '@src/integration/ai/skills/_engine/skill-source.ts';
import { generatorLeaf } from '@src/application/flows/implement/leaves/generator.ts';
import type { InProgressTask } from '@src/domain/entity/task.ts';
import { FULL_AUTO } from '@src/integration/ai/providers/_engine/session-permissions.ts';

describe('generatorLeaf', () => {
  let root: Awaited<ReturnType<typeof makeTmpRoot>>;

  beforeEach(async () => {
    root = await makeTmpRoot();
  });

  afterEach(async () => {
    await root.cleanup();
  });

  const buildDeps = (eventBus = createInMemoryEventBus()) => ({
    provider: createFakeAiProvider({ responses: { implement: '' } }),
    templateLoader: createFsTemplateLoader(defaultTemplatesDir()),
    publishSignal: createPublishSignal(eventBus, 'generator'),
    // The contract-driven generator renders sidecars via the WriteFile port. The legacy
    // tests below cover the leaf's pre-spawn behaviour (prompt persistence, round-event
    // boundary) so a no-op writer is sufficient — the new audit-[10] grid lives in
    // generator-contract.test.ts and exercises the sidecar render path end-to-end.
    writeFile: async () => Result.ok(undefined),
    cwd: absolutePath('/tmp/ralph/fake-cwd'),
    sprintDir: absolutePath('/tmp/ralph/fake-sprint-dir'),
    progressFile: absolutePath('/tmp/ralph/fake-sprint-dir/progress.md'),
    providerId: 'claude-code',
    model: 'test-model',
    clock: () => FIXED_NOW,
    logger: noopLogger,
    eventBus,
    maxTurns: 5,
    plateauThreshold: 3,
    correctiveRetries: 2,
  });

  const baseCtx = (task: ReturnType<typeof makeInProgressTaskWithRunningAttempt>): ImplementCtx => ({
    sprintId: task.id as unknown as ImplementCtx['sprintId'],
    tasks: [task],
    currentTask: task,
    progressFile: absolutePath(join(String(root.root), 'progress.md')),
    taskWorkspaceRoot: root.root,
    currentRoundNum: 1,
  });

  it('persists generator prompt.md under rounds/<N>/generator/ on round 1', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const leaf = generatorLeaf(buildDeps(), task.id);
    const result = await leaf.execute(baseCtx(task));
    expect(result.ok).toBe(true);

    const promptPath = join(String(root.root), 'rounds', '1', 'generator', 'prompt.md');
    const content = await fs.readFile(promptPath, 'utf8');
    expect(content).toContain(task.name);
    // Marker line from the implement template — proves a fully-rendered prompt is on disk.
    expect(content).toContain('# Task Execution Protocol');
  });

  it('spawns full-auto with cwd at the repo, mounting the sandbox then the sprint dir', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const deps = buildDeps();
    const controller = new AbortController();
    const result = await generatorLeaf(deps, task.id).execute(baseCtx(task), controller.signal);
    expect(result.ok).toBe(true);

    const session = deps.provider.recordedSessions[0];
    expect(session?.cwd).toBe(deps.cwd);
    expect(session?.additionalRoots).toEqual([root.root, deps.sprintDir]);
    expect(session?.permissions).toBe(FULL_AUTO);
    expect(session?.role).toBe('generator');
    expect(String(session?.outputDir)).toBe(join(String(root.root), 'rounds', '1', 'generator'));
    expect(String(session?.bodyFile)).toBe(join(String(root.root), 'rounds', '1', 'generator', 'body.txt'));
    expect(session?.abortSignal).toBe(controller.signal);
  });

  it('folds the spawn`s reported usage onto the per-attempt cost accumulators (settle reads these)', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const deps = {
      ...buildDeps(),
      provider: createFakeAiProvider({
        responses: { implement: '' },
        usage: { implement: { inputTokens: 1_000, outputTokens: 200, durationMs: 5_000 } },
      }),
    };
    const leaf = generatorLeaf(deps, task.id);

    const first = await leaf.execute(baseCtx(task));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.ctx.currentAttemptInputTokens).toBe(1_000);
    expect(first.value.ctx.currentAttemptOutputTokens).toBe(200);
    expect(first.value.ctx.currentAttemptDurationMs).toBe(5_000);

    // A second turn of the SAME attempt ADDS to the running totals rather than replacing them.
    const second = await leaf.execute({ ...first.value.ctx, currentRoundNum: 2 });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.ctx.currentAttemptInputTokens).toBe(2_000);
    expect(second.value.ctx.currentAttemptOutputTokens).toBe(400);
    expect(second.value.ctx.currentAttemptDurationMs).toBe(10_000);
  });

  it('leaves the cost accumulators undefined when the provider reports no usage', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const leaf = generatorLeaf(buildDeps(), task.id);
    const result = await leaf.execute(baseCtx(task));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.ctx.currentAttemptInputTokens).toBeUndefined();
    expect(result.value.ctx.currentAttemptOutputTokens).toBeUndefined();
    expect(result.value.ctx.currentAttemptDurationMs).toBeUndefined();
  });

  it('persists round 2 prompt with the prior critique injected', async () => {
    const base = makeInProgressTaskWithRunningAttempt();
    const critiqued = recordRunningAttemptCritique(
      base,
      'Tests fail on the empty-string boundary; cover it before re-submitting.'
    );
    expect(critiqued.ok).toBe(true);
    if (!critiqued.ok) return;
    const task = critiqued.value;

    // Round number now flows from `ctx.currentRoundNum` (resolved by the upstream
    // `resolve-round-num` leaf in production); the test feeds it directly.
    await fs.mkdir(join(String(root.root), 'rounds', '1', 'generator'), { recursive: true });

    const leaf = generatorLeaf(buildDeps(), task.id);
    const result = await leaf.execute({ ...baseCtx(task), currentRoundNum: 2 });
    expect(result.ok).toBe(true);

    const promptPath = join(String(root.root), 'rounds', '2', 'generator', 'prompt.md');
    const content = await fs.readFile(promptPath, 'utf8');
    expect(content).toContain('## Prior Critique');
    expect(content).toContain('Tests fail on the empty-string boundary');
  });

  it('injects the prior-learnings block into the full prompt when ctx.priorLearnings is present', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const leaf = generatorLeaf(buildDeps(), task.id);
    const result = await leaf.execute({
      ...baseCtx(task),
      priorLearnings: [
        {
          v: 1,
          id: 'abc123',
          text: 'this repo runs tests via a custom harness',
          appliesTo: 'test setup',
          repo: '/repo',
          repoName: 'repo',
          taskKind: 'feature',
          sprintId: 'sprint-prior',
          taskId: 'task-prior',
          timestamp: String(FIXED_NOW),
          promotedAt: null,
        },
      ],
    });
    expect(result.ok).toBe(true);

    const content = await fs.readFile(join(String(root.root), 'rounds', '1', 'generator', 'prompt.md'), 'utf8');
    expect(content).toContain('## From prior sprints');
    expect(content).toContain('this repo runs tests via a custom harness');
    expect(content).toContain('(applies to test setup)');
  });

  it('gates out a prior-learning with no topical relevance to the current task while keeping a relevant one', async () => {
    // Default fixture task ('do-the-work', criterion 'runs to completion') derives taskKind
    // 'other' — the relevant record qualifies via that taskKind match; the irrelevant record
    // shares only a repo match (never a qualifying signal on its own — see the abstain gate in
    // `compose-prior-learnings.ts`) and no taskKind/appliesTo/text overlap with the task's prose.
    const task = makeInProgressTaskWithRunningAttempt();
    const leaf = generatorLeaf(buildDeps(), task.id);
    const result = await leaf.execute({
      ...baseCtx(task),
      priorLearnings: [
        {
          v: 1,
          id: 'relevant',
          text: 'this task kind benefits from running the smoke suite first',
          repo: '/some/other/repo',
          repoName: 'other-repo',
          taskKind: 'other',
          sprintId: 'sprint-prior',
          taskId: 'task-prior',
          timestamp: String(FIXED_NOW),
          promotedAt: null,
        },
        {
          v: 1,
          id: 'irrelevant',
          text: 'swap ci cache backend to redis for faster builds',
          appliesTo: 'ci pipeline config',
          repo: '/tmp/ralph/fake-cwd',
          repoName: 'repo',
          taskKind: 'chore',
          sprintId: 'sprint-prior',
          taskId: 'task-prior',
          timestamp: String(FIXED_NOW),
          promotedAt: null,
        },
      ],
    });
    expect(result.ok).toBe(true);

    const content = await fs.readFile(join(String(root.root), 'rounds', '1', 'generator', 'prompt.md'), 'utf8');
    expect(content).toContain('this task kind benefits from running the smoke suite first');
    expect(content).not.toContain('swap ci cache backend to redis');
  });

  it('injects the dimension-trajectory block into prompt.md when ctx.plateauHistory shows a still-failing dimension', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const leaf = generatorLeaf(buildDeps(), task.id);
    const failed = (dims: readonly string[]) => ({
      evaluation: {
        type: 'evaluation' as const,
        status: 'failed' as const,
        dimensions: dims.map((d) => ({ dimension: d, passed: false, finding: 'x' })),
        timestamp: FIXED_NOW,
      },
    });
    const result = await leaf.execute({
      ...baseCtx(task),
      currentRoundNum: 2,
      plateauHistory: [failed(['correctness']), failed(['correctness'])],
    });
    expect(result.ok).toBe(true);

    const content = await fs.readFile(join(String(root.root), 'rounds', '2', 'generator', 'prompt.md'), 'utf8');
    expect(content).toContain('## Dimension trajectory');
    expect(content).toContain('correctness: STILL FAILING');
  });

  it('writes prompt.md atomically — no .tmp leftover on the target dir', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const leaf = generatorLeaf(buildDeps(), task.id);
    await leaf.execute(baseCtx(task));

    const dir = join(String(root.root), 'rounds', '1', 'generator');
    const entries = await fs.readdir(dir);
    expect(entries).toContain('prompt.md');
    expect(entries.filter((e) => e.includes('.tmp.'))).toEqual([]);
  });

  it('emits task-round-started with the current round, attempt, and totalCap', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const eventBus = createInMemoryEventBus();
    const events: AppEvent[] = [];
    eventBus.subscribe((e) => {
      events.push(e);
    });
    const leaf = generatorLeaf({ ...buildDeps(eventBus), maxTurns: 7 }, task.id);
    await leaf.execute(baseCtx(task));

    const rounds = events.filter((e): e is TaskRoundStartedEvent => e.type === 'task-round-started');
    expect(rounds).toHaveLength(1);
    expect(rounds[0]).toMatchObject({
      type: 'task-round-started',
      taskId: String(task.id),
      attemptN: 1,
      roundN: 1,
      totalCap: 7,
    });
  });

  it('counts a free resume as the attempt it continues on task-round-started', async () => {
    const crashed = makeInProgressTaskWithRunningAttempt();
    const settled = failCurrentAttempt(crashed, FIXED_LATER, 'aborted', { abortCause: 'harness-interrupted' });
    if (!settled.ok) throw new Error(settled.error.message);
    const resumed = startNextAttempt(settled.value, FIXED_LATER);
    if (!resumed.ok) throw new Error(resumed.error.message);
    const task: InProgressTask = resumed.value;
    const eventBus = createInMemoryEventBus();
    const events: AppEvent[] = [];
    eventBus.subscribe((e) => {
      events.push(e);
    });
    await generatorLeaf(buildDeps(eventBus), task.id).execute(baseCtx(task));

    const rounds = events.filter((e): e is TaskRoundStartedEvent => e.type === 'task-round-started');
    expect(rounds[0]).toMatchObject({ attemptN: 2, budgetedAttemptN: 1, resumed: true });
  });

  it('emits a synthesised log event for the recent-events tail', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const eventBus = createInMemoryEventBus();
    const events: AppEvent[] = [];
    eventBus.subscribe((e) => {
      events.push(e);
    });
    // Real event-bus logger so the leaf's `logger.named('task.round-started').info(...)` call
    // surfaces as a `log` AppEvent — matches production wiring (`wire()` always passes the
    // bus logger).
    const logger = createEventBusLogger({ eventBus, clock: IsoTimestamp.now });
    const leaf = generatorLeaf({ ...buildDeps(eventBus), logger }, task.id);
    await leaf.execute(baseCtx(task));

    const logs = events.filter((e) => e.type === 'log' && e.message.includes('round 1/5 of attempt 1'));
    expect(logs.length).toBeGreaterThan(0);
  });

  it('emits monotonic round numbers across two iterations of the same task', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const eventBus = createInMemoryEventBus();
    const events: AppEvent[] = [];
    eventBus.subscribe((e) => {
      events.push(e);
    });
    const leaf = generatorLeaf(buildDeps(eventBus), task.id);

    const first = await leaf.execute(baseCtx(task));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    // In production the upstream `resolve-round-num` leaf bumps `currentRoundNum` between
    // iterations; the test simulates that handoff.
    const second = await leaf.execute({ ...first.value.ctx, currentRoundNum: 2 });
    expect(second.ok).toBe(true);

    const rounds = events.filter((e): e is TaskRoundStartedEvent => e.type === 'task-round-started');
    expect(rounds.map((r) => r.roundN)).toEqual([1, 2]);
  });

  it("threads the captured generator sessionId across rounds: round 2 forwards round 1's id as session.resume", async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const eventBus = createInMemoryEventBus();
    // Per-round sessionIds: round 1 reports "gen-r1"; round 2 (resume) reports "gen-r1" again
    // (Claude returns the same session_id on a resume — and even if it didn't, the contract is
    // "whatever the adapter wrote to disk is what gets resumed next"). The point of the test is
    // that the SECOND call's session.resume matches the FIRST call's captured id.
    const provider = createFakeAiProvider({
      responses: { implement: '', 'implement-continuation': '' },
      sessionIds: {
        // Round 1 sends the full `implement` prompt; round 2 (resumed) sends the
        // `implement-continuation` prompt — script both so each round captures its own id.
        // Distinct ids per round so the assertion catches "wrong round id forwarded" bugs.
        implement: 'gen-r1',
        'implement-continuation': 'gen-r2',
      },
    });
    const leaf = generatorLeaf({ ...buildDeps(eventBus), provider }, task.id);

    const first = await leaf.execute(baseCtx(task));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    // Round 1: no prior id → resume must be absent on the session descriptor.
    expect(provider.recordedSessions[0]?.resume).toBeUndefined();
    // Round 1's captured id lands on ctx so the next round can pick it up.
    expect(first.value.ctx.priorGeneratorSessionId).toBe('gen-r1');

    const second = await leaf.execute({ ...first.value.ctx, currentRoundNum: 2 });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    // Round 2: the leaf MUST forward round 1's captured id as the resume target.
    expect(provider.recordedSessions[1]?.resume).toBe('gen-r1');
    // After round 2, the latest captured id wins (and replaces the prior one in ctx).
    expect(second.value.ctx.priorGeneratorSessionId).toBe('gen-r2');
  });

  it('uses task.escalatedToModel as the spawn model when the task carries an escalation', async () => {
    const initial = makeInProgressTaskWithRunningAttempt();
    const stamped = recordTaskEscalation(initial, 'claude-sonnet-4-6', 'claude-opus-4-8');
    if (!stamped.ok) throw stamped.error;
    const task = stamped.value;
    const provider = createFakeAiProvider({ responses: { implement: '' } });
    const leaf = generatorLeaf({ ...buildDeps(), provider, model: 'claude-sonnet-4-6' }, task.id);
    const result = await leaf.execute(baseCtx(task));
    expect(result.ok).toBe(true);
    expect(provider.recordedSessions[0]?.model).toBe('claude-opus-4-8');
  });

  // A task escalated before an upgrade retired its target persists the retired slug in
  // `escalatedToModel`; resuming it must spawn the live successor, not the rejected id.
  it.each([
    ['github-copilot', 'claude-haiku-4.5', 'claude-sonnet-4.6', 'claude-sonnet-5'],
    ['openai-codex', 'gpt-5.4-mini', 'gpt-5.4', 'gpt-6-sol'],
    ['github-copilot', 'gpt-5-mini', 'gpt-5.5', 'gpt-5.6-sol'],
  ])('remaps a retired %s escalatedToModel (%s -> %s) to %s at spawn', async (providerId, from, to, expected) => {
    const stamped = recordTaskEscalation(makeInProgressTaskWithRunningAttempt(), from, to);
    if (!stamped.ok) throw stamped.error;
    const task = stamped.value;
    const provider = createFakeAiProvider({ responses: { implement: '' } });
    const leaf = generatorLeaf({ ...buildDeps(), provider, providerId, model: from }, task.id);
    const result = await leaf.execute(baseCtx(task));
    expect(result.ok).toBe(true);
    expect(provider.recordedSessions[0]?.model).toBe(expected);
  });

  it('leaves a retired-elsewhere escalatedToModel alone on a provider that still serves it', async () => {
    // `gpt-5.3-codex` is retired on codex but a live Copilot id — the remap is provider-guarded.
    const stamped = recordTaskEscalation(makeInProgressTaskWithRunningAttempt(), 'gpt-5.6-luna', 'gpt-5.3-codex');
    if (!stamped.ok) throw stamped.error;
    const task = stamped.value;
    const provider = createFakeAiProvider({ responses: { implement: '' } });
    const leaf = generatorLeaf(
      { ...buildDeps(), provider, providerId: 'github-copilot', model: 'gpt-5.6-luna' },
      task.id
    );
    const result = await leaf.execute(baseCtx(task));
    expect(result.ok).toBe(true);
    expect(provider.recordedSessions[0]?.model).toBe('gpt-5.3-codex');
  });

  it('falls back to the configured model when the task has no escalatedToModel', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const provider = createFakeAiProvider({ responses: { implement: '' } });
    const leaf = generatorLeaf({ ...buildDeps(), provider, model: 'claude-sonnet-4-6' }, task.id);
    const result = await leaf.execute(baseCtx(task));
    expect(result.ok).toBe(true);
    expect(provider.recordedSessions[0]?.model).toBe('claude-sonnet-4-6');
  });

  it('uses task.escalatedToEffort as the spawn effort when the task carries an effort escalation', async () => {
    // Same-model effort rung: the model is unchanged (no escalatedToModel), but the raised effort
    // must reach the spawn. Without the leaf preferring `escalatedToEffort`, the bump the policy
    // granted would never take effect.
    const initial = makeInProgressTaskWithRunningAttempt();
    const stamped = recordTaskEffortEscalation(initial, 'high');
    if (!stamped.ok) throw stamped.error;
    const task = stamped.value;
    const provider = createFakeAiProvider({ responses: { implement: '' } });
    const leaf = generatorLeaf({ ...buildDeps(), provider, model: 'claude-opus-4-8', effort: 'medium' }, task.id);
    const result = await leaf.execute(baseCtx(task));
    expect(result.ok).toBe(true);
    expect(provider.recordedSessions[0]?.effort).toBe('high');
    // Model stays the configured value — the effort rung never touches the model.
    expect(provider.recordedSessions[0]?.model).toBe('claude-opus-4-8');
  });

  it('clamps a persisted escalatedToEffort to the spawn model ceiling (grok-4.5 tops out at high)', async () => {
    // A task stamped before the per-model clamp may carry `xhigh`, which grok-4.5's CLI rejects.
    const initial = makeInProgressTaskWithRunningAttempt();
    const stamped = recordTaskEffortEscalation(initial, 'xhigh');
    if (!stamped.ok) throw stamped.error;
    const provider = createFakeAiProvider({ responses: { implement: '' } });
    const leaf = generatorLeaf(
      { ...buildDeps(), provider, providerId: 'xai-grok', model: 'grok-4.5', effort: 'medium' },
      stamped.value.id
    );
    const result = await leaf.execute(baseCtx(stamped.value));
    expect(result.ok).toBe(true);
    expect(provider.recordedSessions[0]?.effort).toBe('high');
  });

  it('falls back to the configured effort when the task has no escalatedToEffort', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const provider = createFakeAiProvider({ responses: { implement: '' } });
    const leaf = generatorLeaf({ ...buildDeps(), provider, model: 'claude-opus-4-8', effort: 'medium' }, task.id);
    const result = await leaf.execute(baseCtx(task));
    expect(result.ok).toBe(true);
    expect(provider.recordedSessions[0]?.effort).toBe('medium');
  });

  // Plateau-break: when the escalation policy stamped the task (model bump or same-model nudge),
  // the generator must inject the "change your approach" directive into the prompt.
  it('injects the change-of-approach directive into prompt.md when the task is a plateau-break (escalated)', async () => {
    const initial = makeInProgressTaskWithRunningAttempt();
    // A same-model nudge (top-of-ladder) stamps escalatedFromModel — the directive arms on that
    // PLUS a stall-driven prior attempt: the last settled attempt must carry a plateau /
    // budget-exhausted warning (a malformed retry after a nudge must NOT re-inject the directive).
    const warned = recordRunningAttemptWarning(initial, { kind: 'plateau', dimensions: ['correctness'] });
    if (!warned.ok) throw warned.error;
    const settled = failCurrentAttempt(warned.value, FIXED_LATER, 'failed');
    if (!settled.ok) throw settled.error;
    if (settled.value.status !== 'in_progress') throw new Error('fixture: expected in_progress after fail');
    const reopened = startNextAttempt(settled.value, FIXED_LATER);
    if (!reopened.ok) throw reopened.error;
    const stamped = recordTaskEscalation(reopened.value, 'claude-opus-4-8', 'claude-opus-4-8');
    if (!stamped.ok) throw stamped.error;
    const leaf = generatorLeaf(buildDeps(), stamped.value.id);
    const result = await leaf.execute(baseCtx(stamped.value));
    expect(result.ok).toBe(true);

    const content = await fs.readFile(join(String(root.root), 'rounds', '1', 'generator', 'prompt.md'), 'utf8');
    expect(content).toContain('You have plateaued');
    expect(content).toContain('change your approach');
  });

  it('omits the directive on a malformed retry after a nudge — the new approach was never judged stalled', async () => {
    const initial = makeInProgressTaskWithRunningAttempt();
    // Prior attempt settled with a MALFORMED warning (the evaluator's failure) — even though the
    // nudge stamp persists on the task, the directive must not re-fire.
    const warned = recordRunningAttemptWarning(initial, { kind: 'malformed', detail: 'no verdict' });
    if (!warned.ok) throw warned.error;
    const settled = failCurrentAttempt(warned.value, FIXED_LATER, 'malformed');
    if (!settled.ok) throw settled.error;
    if (settled.value.status !== 'in_progress') throw new Error('fixture: expected in_progress after fail');
    const reopened = startNextAttempt(settled.value, FIXED_LATER);
    if (!reopened.ok) throw reopened.error;
    const stamped = recordTaskEscalation(reopened.value, 'claude-opus-4-8', 'claude-opus-4-8');
    if (!stamped.ok) throw stamped.error;
    const leaf = generatorLeaf(buildDeps(), stamped.value.id);
    await leaf.execute(baseCtx(stamped.value));
    const content = await fs.readFile(join(String(root.root), 'rounds', '1', 'generator', 'prompt.md'), 'utf8');
    expect(content).not.toContain('You have plateaued');
  });

  it('omits the change-of-approach directive when the task has not escalated', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const leaf = generatorLeaf(buildDeps(), task.id);
    await leaf.execute(baseCtx(task));
    const content = await fs.readFile(join(String(root.root), 'rounds', '1', 'generator', 'prompt.md'), 'utf8');
    expect(content).not.toContain('You have plateaued');
  });

  // On a model BUMP (from !== to) the directive is intentionally NOT armed — the stronger model
  // gets the targeted priorCritique, and the "abandon your approach" directive is reserved for the
  // top-of-ladder same-model nudge (from === to).
  it('omits the change-of-approach directive on a model bump (escalatedFromModel !== escalatedToModel)', async () => {
    const initial = makeInProgressTaskWithRunningAttempt();
    const stamped = recordTaskEscalation(initial, 'claude-sonnet-4-6', 'claude-opus-4-8');
    if (!stamped.ok) throw stamped.error;
    const leaf = generatorLeaf(buildDeps(), stamped.value.id);
    const result = await leaf.execute(baseCtx(stamped.value));
    expect(result.ok).toBe(true);
    const content = await fs.readFile(join(String(root.root), 'rounds', '1', 'generator', 'prompt.md'), 'utf8');
    expect(content).not.toContain('You have plateaued');
  });

  // Abort wire (keystone for #1/#5): the runner threads its AbortController signal into every
  // `element.execute(ctx, signal)`; the leaf framework forwards it as the 2nd arg of the
  // use-case `execute(input, signal)`. The generator must carry it onto the spawned session so
  // the headless provider arms its SIGTERM kill ladder. Before this wire the field was always
  // undefined and a manual abort let the child run to completion (stranding lock + spinner).
  it('threads the chain abort signal onto the spawned session so a cancel can kill the child', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const provider = createFakeAiProvider({ responses: { implement: '' } });
    const leaf = generatorLeaf({ ...buildDeps(), provider }, task.id);
    const controller = new AbortController();
    const result = await leaf.execute(baseCtx(task), controller.signal);
    expect(result.ok).toBe(true);
    expect(provider.recordedSessions[0]?.abortSignal).toBe(controller.signal);
  });

  it('leaves the session abortSignal undefined when the runner passes no signal', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const provider = createFakeAiProvider({ responses: { implement: '' } });
    const leaf = generatorLeaf({ ...buildDeps(), provider }, task.id);
    const result = await leaf.execute(baseCtx(task));
    expect(result.ok).toBe(true);
    expect(provider.recordedSessions[0]?.abortSignal).toBeUndefined();
  });

  it('carries a watchdog-killed spawn`s attribution onto ctx.lastExit (settle stamps it on the attempt)', async () => {
    // The one hop between the classifier's ProcessCrashError and the settle that blocks the task:
    // if the leaf drops `abortCause` / `signalOrExitCode` here, every crash-block reads `unknown`.
    const task = makeInProgressTaskWithRunningAttempt();
    const provider = {
      generate: async () =>
        Result.error(
          new ProcessCrashError({
            entity: 'claude-provider',
            state: 'exit-143',
            message: 'claude-provider: process exited with code 143 (signal=SIGTERM): <empty stderr>',
            signalOrExitCode: 'SIGTERM',
            watchdogKilled: true,
          })
        ),
    };
    const leaf = generatorLeaf({ ...buildDeps(), provider }, task.id);

    const result = await leaf.execute(baseCtx(task));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.ctx.lastExit?.kind).toBe('crashed');
    if (result.value.ctx.lastExit?.kind !== 'crashed') return;
    expect(result.value.ctx.lastExit.abortCause).toBe('watchdog-killed');
    expect(result.value.ctx.lastExit.signalOrExitCode).toBe('SIGTERM');
    // Marks the tree as unreviewed half-work, which the commit guard refuses.
    expect(result.value.ctx.lastExit.role).toBe('generator');
    // A crash is not a block — finalize decides whether the crash blocks the task.
    expect(result.value.ctx.lastBlockReason).toBeUndefined();
  });

  it('publishes a banner-clear for the escalation banner when a new round starts', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const eventBus = createInMemoryEventBus();
    const events: AppEvent[] = [];
    eventBus.subscribe((e) => events.push(e));
    const leaf = generatorLeaf(buildDeps(eventBus), task.id);
    await leaf.execute(baseCtx(task));
    const clears = events.filter(
      (e): e is Extract<AppEvent, { type: 'banner-clear' }> =>
        e.type === 'banner-clear' && e.id === escalationBannerId(String(task.id))
    );
    expect(clears).toHaveLength(1);
  });

  it('publishes the round event regardless of the AI call outcome (event fires before the call)', async () => {
    const task = makeInProgressTaskWithRunningAttempt();
    const eventBus = createInMemoryEventBus();
    const events: AppEvent[] = [];
    eventBus.subscribe((e) => {
      events.push(e);
    });
    const deps = {
      ...buildDeps(eventBus),
      // Provider that fails — the boundary event must still fire because it is emitted
      // BEFORE `consumeSignals(...)` runs.
      provider: {
        async generate() {
          return Result.error(
            new InvalidStateError({
              entity: 'provider',
              currentState: 'broken',
              attemptedAction: 'generate',
              message: 'simulated provider error',
            })
          );
        },
      } as unknown as ReturnType<typeof createFakeAiProvider>,
    };
    const leaf = generatorLeaf(deps, task.id);
    await leaf.execute(baseCtx(task));

    const rounds = events.filter((e) => e.type === 'task-round-started');
    expect(rounds).toHaveLength(1);
  });

  // Prompt selection by session continuity. The FIRST turn of a session thread (no prior id)
  // re-sends the full brief; a RESUMED turn (prior id present) sends the slim continuation
  // prompt. A provider that never reports a session id keeps getting the full prompt because the
  // discriminant — `priorGeneratorSessionId` — is the same field `--resume` consumes.
  describe('prompt selection by session continuity', () => {
    const readPrompt = async (round: number): Promise<string> =>
      fs.readFile(join(String(root.root), 'rounds', String(round), 'generator', 'prompt.md'), 'utf8');

    it('sends the FULL implement prompt on the first turn (no prior session id)', async () => {
      const task = makeInProgressTaskWithRunningAttempt();
      const leaf = generatorLeaf(buildDeps(), task.id);
      const result = await leaf.execute(baseCtx(task));
      expect(result.ok).toBe(true);

      const content = await readPrompt(1);
      expect(content).toContain('# Task Execution Protocol');
      expect(content).not.toContain('# Continue — Round');
    });

    it('sends the CONTINUATION prompt on a resumed turn (prior session id present)', async () => {
      // A provider that reports a session id so round 1 lands `priorGeneratorSessionId` on ctx.
      const provider = createFakeAiProvider({
        responses: { implement: '', 'implement-continuation': '' },
        sessionIds: { implement: 'gen-1' },
      });
      const task = makeInProgressTaskWithRunningAttempt();
      const leaf = generatorLeaf({ ...buildDeps(), provider }, task.id);

      const first = await leaf.execute(baseCtx(task));
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      expect(first.value.ctx.priorGeneratorSessionId).toBe('gen-1');
      // Round 1 used the full brief.
      expect(await readPrompt(1)).toContain('# Task Execution Protocol');

      await fs.mkdir(join(String(root.root), 'rounds', '2', 'generator'), { recursive: true });
      const second = await leaf.execute({ ...first.value.ctx, currentRoundNum: 2 });
      expect(second.ok).toBe(true);

      // Round 2 resumed → the continuation prompt, which names the round and omits the full brief.
      const round2 = await readPrompt(2);
      expect(round2).toContain('# Continue — Round 2');
      expect(round2).not.toContain('# Task Execution Protocol');
    });

    it('hands the provider the FULL prompt as coldPrompt on a resumed turn (stale-resume fallback)', async () => {
      const provider = createFakeAiProvider({
        responses: { implement: '', 'implement-continuation': '' },
        sessionIds: { implement: 'gen-1' },
      });
      const task = makeInProgressTaskWithRunningAttempt();
      const leaf = generatorLeaf({ ...buildDeps(), provider }, task.id);

      const first = await leaf.execute(baseCtx(task));
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      await fs.mkdir(join(String(root.root), 'rounds', '2', 'generator'), { recursive: true });
      const second = await leaf.execute({ ...first.value.ctx, currentRoundNum: 2 });
      expect(second.ok).toBe(true);

      const [round1, round2] = provider.recordedSessions;
      // Round 1 is already the full prompt — nothing to hold in reserve.
      expect(round1!.coldPrompt).toBeUndefined();
      expect(round2!.resume).toBe('gen-1');
      expect(round2!.prompt).toContain('# Continue — Round 2');
      expect(round2!.coldPrompt).toContain('# Task Execution Protocol');
      expect(round2!.coldPrompt).not.toContain('# Continue — Round');
    });

    it('sends the CRASH-RESUME prompt on the seeded session after a harness interruption, then clears the flag', async () => {
      const provider = createFakeAiProvider({
        responses: { implement: '', 'implement-crash-resume': '', 'implement-continuation': '' },
        sessionIds: { 'implement-crash-resume': 'gen-live', 'implement-continuation': 'gen-live' },
      });
      const task = makeInProgressTaskWithRunningAttempt();
      const leaf = generatorLeaf({ ...buildDeps(), provider }, task.id);

      const first = await leaf.execute({
        ...baseCtx(task),
        priorGeneratorSessionId: 'gen-live' as ImplementCtx['priorGeneratorSessionId'],
        crashResumePending: true,
      });
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      const [resumed] = provider.recordedSessions;
      expect(resumed!.resume).toBe('gen-live');
      expect(resumed!.prompt).toContain('# Resume — Interrupted Attempt');
      expect(resumed!.prompt).toContain('git status');
      // A vanished session falls back to the full brief, never to the slim resume message.
      expect(resumed!.coldPrompt).toContain('# Task Execution Protocol');
      expect(resumed!.coldPrompt).not.toContain('# Resume — Interrupted Attempt');
      expect(first.value.ctx.crashResumePending).toBeUndefined();

      // The next round of the same thread is an ordinary continuation.
      await fs.mkdir(join(String(root.root), 'rounds', '2', 'generator'), { recursive: true });
      const second = await leaf.execute({ ...first.value.ctx, currentRoundNum: 2 });
      expect(second.ok).toBe(true);
      expect(provider.recordedSessions[1]!.prompt).toContain('# Continue — Round 2');
    });

    // The done-criteria re-injection (`{{VERIFICATION_CRITERIA_SECTION}}`) exists precisely so a
    // compacted or cold-resumed session is never left without the definition of done — that
    // guarantee only holds if the real call site threads `task` into the continuation branch.
    it('re-injects the done-criteria into the CONTINUATION prompt (round 2+)', async () => {
      const provider = createFakeAiProvider({
        responses: { implement: '', 'implement-continuation': '' },
        sessionIds: { implement: 'gen-1' },
      });
      const task = makeInProgressTaskWithRunningAttempt();
      const leaf = generatorLeaf({ ...buildDeps(), provider }, task.id);

      const first = await leaf.execute(baseCtx(task));
      expect(first.ok).toBe(true);
      if (!first.ok) return;

      await fs.mkdir(join(String(root.root), 'rounds', '2', 'generator'), { recursive: true });
      const second = await leaf.execute({ ...first.value.ctx, currentRoundNum: 2 });
      expect(second.ok).toBe(true);

      const round2 = await readPrompt(2);
      expect(round2).toContain('# Continue — Round 2');
      expect(round2).toContain('## Done criteria');
      expect(round2).toContain('runs to completion');
    });

    it('always sends the FULL prompt when the provider never reports a session id', async () => {
      // No `sessionIds` configured → `priorGeneratorSessionId` is never set, so every round sends
      // the full prompt. This is the non-Claude-resume path (a provider that can't resume threads).
      const provider = createFakeAiProvider({ responses: { implement: '' } });
      const task = makeInProgressTaskWithRunningAttempt();
      const leaf = generatorLeaf({ ...buildDeps(), provider }, task.id);

      const first = await leaf.execute(baseCtx(task));
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      expect(first.value.ctx.priorGeneratorSessionId).toBeUndefined();

      await fs.mkdir(join(String(root.root), 'rounds', '2', 'generator'), { recursive: true });
      const second = await leaf.execute({ ...first.value.ctx, currentRoundNum: 2 });
      expect(second.ok).toBe(true);

      // Both rounds carry the full brief — never the continuation prompt.
      expect(await readPrompt(1)).toContain('# Task Execution Protocol');
      expect(await readPrompt(2)).toContain('# Task Execution Protocol');
      expect(await readPrompt(2)).not.toContain('# Continue — Round');
    });
  });

  // `{{PROJECT_TOOLING}}` naming (research-quickwins): the FULL prompt threads the bound
  // agent-definition name + this flow's installed skills so the generator sees explicitly-named
  // tooling instead of the template's default "(none detected)" fallback.
  describe('project tooling catalog', () => {
    const fakeSkillSource = (): SkillSource => ({
      getForFlow: async () =>
        Result.ok([
          {
            name: 'alignment',
            description: 'Confirm scope before diving into work',
            content: '# alignment\n',
          },
        ]),
      getByName: async () => Result.ok(undefined),
    });

    it('names the bound agent definition and installed skills in the FULL prompt', async () => {
      const task = makeInProgressTaskWithRunningAttempt();
      const leaf = generatorLeaf(
        { ...buildDeps(), agentDefinitionName: 'code-reviewer', skillSource: fakeSkillSource() },
        task.id
      );
      const result = await leaf.execute(baseCtx(task));
      expect(result.ok).toBe(true);

      const content = await fs.readFile(join(String(root.root), 'rounds', '1', 'generator', 'prompt.md'), 'utf8');
      expect(content).toContain('- Subagent: `code-reviewer`');
      expect(content).toContain('- Skill: `alignment` — Confirm scope before diving into work');
      expect(content).not.toContain('(none detected)');
    });

    it('falls back to the template default when neither an agent definition nor skills are available', async () => {
      const task = makeInProgressTaskWithRunningAttempt();
      const leaf = generatorLeaf({ ...buildDeps(), skillSource: emptySkillSource }, task.id);
      const result = await leaf.execute(baseCtx(task));
      expect(result.ok).toBe(true);

      const content = await fs.readFile(join(String(root.root), 'rounds', '1', 'generator', 'prompt.md'), 'utf8');
      expect(content).toContain('(none detected)');
      expect(content).not.toContain('- Subagent:');
      expect(content).not.toContain('- Skill:');
    });
  });

  // Select-K prior-attempt summaries (arXiv 2604.16529, PDR half) — the current task's own settled attempt
  // history, distinct from `priorLearnings` (cross-sprint) and `priorEpisodes` (sibling tasks).
  // Unlike those two, this section is round-relevant context, so it rides BOTH the full prompt
  // (round 1) and the continuation prompt (round 2+) — see `buildGeneratorPrompt`'s `sharedValues`.
  describe('prior-attempts section', () => {
    // Attempt 1 settles `failed` and re-opens as attempt 2 (running) — mirrors the
    // `startNextAttempt`/`failCurrentAttempt` handoff already exercised by the plateau-break
    // tests above.
    const taskWithOneSettledAttempt = () => {
      const initial = makeInProgressTaskWithRunningAttempt();
      const settled = failCurrentAttempt(initial, FIXED_LATER, 'failed');
      if (!settled.ok) throw settled.error;
      if (settled.value.status !== 'in_progress') throw new Error('fixture: expected in_progress after fail');
      const reopened = startNextAttempt(settled.value, FIXED_LATER);
      if (!reopened.ok) throw reopened.error;
      return reopened.value;
    };

    it('omits the section when no attempt on the task has settled yet', async () => {
      const task = makeInProgressTaskWithRunningAttempt();
      const leaf = generatorLeaf(buildDeps(), task.id);
      const result = await leaf.execute(baseCtx(task));
      expect(result.ok).toBe(true);

      const content = await fs.readFile(join(String(root.root), 'rounds', '1', 'generator', 'prompt.md'), 'utf8');
      expect(content).not.toContain('<prior_attempts>\n');
    });

    it('renders settled prior attempts into the FULL prompt', async () => {
      const task = taskWithOneSettledAttempt();
      const leaf = generatorLeaf(buildDeps(), task.id);
      const result = await leaf.execute(baseCtx(task));
      expect(result.ok).toBe(true);

      const content = await fs.readFile(join(String(root.root), 'rounds', '1', 'generator', 'prompt.md'), 'utf8');
      expect(content).toContain('<prior_attempts>');
      expect(content).toContain('Attempt 1: failed');
    });

    it('also renders settled prior attempts into the CONTINUATION prompt (round 2+)', async () => {
      const task = taskWithOneSettledAttempt();
      const provider = createFakeAiProvider({
        responses: { implement: '', 'implement-continuation': '' },
        sessionIds: { implement: 'gen-1' },
      });
      const leaf = generatorLeaf({ ...buildDeps(), provider }, task.id);

      const first = await leaf.execute(baseCtx(task));
      expect(first.ok).toBe(true);
      if (!first.ok) return;

      await fs.mkdir(join(String(root.root), 'rounds', '2', 'generator'), { recursive: true });
      const second = await leaf.execute({ ...first.value.ctx, currentRoundNum: 2 });
      expect(second.ok).toBe(true);

      const round2 = await fs.readFile(join(String(root.root), 'rounds', '2', 'generator', 'prompt.md'), 'utf8');
      expect(round2).toContain('# Continue — Round 2');
      expect(round2).toContain('<prior_attempts>');
      expect(round2).toContain('Attempt 1: failed');
    });
  });

  // Reproduction-first (arXiv-grounded: reproduction tests are the dominant single planning
  // factor for defect-shaped tasks) — like prior-attempts, this is round-relevant context (the
  // generator must keep the reproduction test passing across retries), so it rides BOTH the full
  // prompt (round 1) and the continuation prompt (round 2+).
  describe('reproduction section', () => {
    const reproductionArtifact: ImplementCtx['reproductionArtifact'] = {
      testPath: 'tests/unit/foo.test.ts',
      runCommand: 'npx vitest run tests/unit/foo.test.ts',
      observedFailure: 'AssertionError: expected 200 to equal 404',
      relevantTests: ['tests/unit/bar.test.ts'],
      checksum: 'deadbeef',
    };

    it('omits the section when ctx.reproductionArtifact is absent (non-defect-shaped task)', async () => {
      const task = makeInProgressTaskWithRunningAttempt();
      const leaf = generatorLeaf(buildDeps(), task.id);
      const result = await leaf.execute(baseCtx(task));
      expect(result.ok).toBe(true);

      const content = await fs.readFile(join(String(root.root), 'rounds', '1', 'generator', 'prompt.md'), 'utf8');
      expect(content).not.toContain('<reproduction>\n');
    });

    it('renders the validated reproduction into the FULL prompt', async () => {
      const task = makeInProgressTaskWithRunningAttempt();
      const leaf = generatorLeaf(buildDeps(), task.id);
      const result = await leaf.execute({ ...baseCtx(task), reproductionArtifact });
      expect(result.ok).toBe(true);

      const content = await fs.readFile(join(String(root.root), 'rounds', '1', 'generator', 'prompt.md'), 'utf8');
      expect(content).toContain('<reproduction>');
      expect(content).toContain('tests/unit/foo.test.ts');
      expect(content).toContain('npx vitest run tests/unit/foo.test.ts');
      expect(content).toContain('AssertionError: expected 200 to equal 404');
    });

    it('also renders the reproduction into the CONTINUATION prompt (round 2+)', async () => {
      const task = makeInProgressTaskWithRunningAttempt();
      const provider = createFakeAiProvider({
        responses: { implement: '', 'implement-continuation': '' },
        sessionIds: { implement: 'gen-1' },
      });
      const leaf = generatorLeaf({ ...buildDeps(), provider }, task.id);

      const first = await leaf.execute({ ...baseCtx(task), reproductionArtifact });
      expect(first.ok).toBe(true);
      if (!first.ok) return;

      await fs.mkdir(join(String(root.root), 'rounds', '2', 'generator'), { recursive: true });
      const second = await leaf.execute({ ...first.value.ctx, currentRoundNum: 2 });
      expect(second.ok).toBe(true);

      const round2 = await fs.readFile(join(String(root.root), 'rounds', '2', 'generator', 'prompt.md'), 'utf8');
      expect(round2).toContain('# Continue — Round 2');
      expect(round2).toContain('<reproduction>');
      expect(round2).toContain('tests/unit/foo.test.ts');
    });
  });

  describe('restored-work section', () => {
    const MSG = 'ralphctl/s1/t1/blocked-diff';
    const STAT = { files: 5, insertions: 142, deletions: 38 } as const;
    const CRITIQUE = 'Retries never back off; the 429 path hammers the API.';

    const unwrap = <T, E>(r: Result<T, E>): T => {
      if (!r.ok) throw new Error(`fixture: ${String(r.error)}`);
      return r.value as T;
    };

    // Block after a critiqued attempt, unblock (archives the run), relaunch, and stamp the pop.
    const relaunchedWithRestoredDraft = (): InProgressTask => {
      const started = unwrap(startNextAttempt(makeTodoTask(), FIXED_NOW, 'session-1'));
      const critiqued = unwrap(recordRunningAttemptCritique(started, CRITIQUE));
      const failed = unwrap(failCurrentAttempt(critiqued, FIXED_LATER, 'failed'));
      const blocked = withQuarantinedDiff(
        unwrap(markTaskBlocked(failed, 'attempt budget exhausted', 'own')),
        MSG,
        STAT,
        1
      );
      const revived = unwrap(unblockTask(blocked));
      const relaunched = unwrap(startNextAttempt(revived, FIXED_LATEST, 'session-2'));
      return unwrap(stampPriorWorkOutcome(relaunched, { kind: 'restored', stashMessage: MSG, stat: STAT }));
    };

    it('renders the restored stat and the retired critique into the FULL prompt', async () => {
      const task = relaunchedWithRestoredDraft();
      const leaf = generatorLeaf(buildDeps(), task.id);
      const result = await leaf.execute(baseCtx(task));
      expect(result.ok).toBe(true);

      const content = await fs.readFile(join(String(root.root), 'rounds', '1', 'generator', 'prompt.md'), 'utf8');
      const block = /<restored_work>\n([\s\S]*?)\n<\/restored_work>/.exec(content)?.[1];
      expect(block).toContain('5 files, +142 -38 lines');
      expect(block).toContain(CRITIQUE);
    });

    it('omits the section for an ordinary task', async () => {
      const task = makeInProgressTaskWithRunningAttempt();
      const leaf = generatorLeaf(buildDeps(), task.id);
      const result = await leaf.execute(baseCtx(task));
      expect(result.ok).toBe(true);

      const content = await fs.readFile(join(String(root.root), 'rounds', '1', 'generator', 'prompt.md'), 'utf8');
      expect(content).not.toContain('<restored_work>\n');
    });
  });
});
