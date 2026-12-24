/**
 * The implement flow over a real git repository, on the serial or the parallel path. The AI provider
 * (each turn writes real files into the session cwd), the shell runner and the repositories are fakes;
 * git, the chain, the prompts and every file the flow writes are real.
 */
import { promises as fs } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Result } from '@src/domain/result.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import { ProcessCrashError } from '@src/domain/value/error/process-crash-error.ts';
import {
  createSprintExecution,
  setExecutionBaselineBrokenPolicy,
  setExecutionBranch,
} from '@src/domain/entity/sprint-execution.ts';
import type { VerifyGate } from '@src/domain/entity/repository.ts';
import type { Task } from '@src/domain/entity/task.ts';
import type { PriorWorkChoice } from '@src/domain/entity/task-prior-work.ts';
import type { HarnessSignal } from '@src/domain/signal.ts';
import { unblockTaskUseCase } from '@src/business/task/unblock-task.ts';
import { quarantineStashMessage } from '@src/domain/value/quarantine-stash-message.ts';
import type { HeadlessAiProvider } from '@src/integration/ai/providers/_engine/headless-ai-provider.ts';
import { createFsTemplateLoader, defaultTemplatesDir } from '@src/integration/ai/prompts/_engine/fs-template-loader.ts';
import { writeJsonAtomic } from '@src/integration/io/fs.ts';
import { createGitRunner, type GitRunner } from '@src/integration/io/git-runner.ts';
import type { ShellScriptRunner } from '@src/integration/io/shell-script-runner.ts';
import { createFileLocker } from '@src/integration/io/file-locker.ts';
import { createAtomicWriteFile } from '@src/integration/io/write-file-atomic.ts';
import { createAppendFile } from '@src/integration/io/append-file-adapter.ts';
import { createInMemoryEventBus } from '@src/integration/observability/in-memory-event-bus.ts';
import { createRunner } from '@src/application/chain/run/runner.ts';
import type { Element } from '@src/application/chain/element.ts';
import type { ImplementCtx } from '@src/application/flows/implement/ctx.ts';
import type { ImplementDeps } from '@src/application/flows/implement/deps.ts';
import {
  createImplementFlow,
  type CreateImplementFlowOpts,
  planImplementWaves,
} from '@src/application/flows/implement/flow.ts';
import { buildAttemptReadConfig } from '@src/application/flows/implement/leaves/attempt-body.ts';
import { retryStashMessage } from '@src/application/flows/implement/leaves/quarantine-retry-diff.ts';
import { createParallelImplementElement } from '@src/application/flows/implement/parallel-element.ts';
import { buildWaveBranches, createFoldQueue, worktreePathFor } from '@src/application/flows/implement/wave-branch.ts';
import {
  absolutePath,
  FIXED_LATER,
  FIXED_NOW,
  FIXED_REPOSITORY_ID,
  makeApprovedTicket,
  makePlannedSprint,
  makeTodoTask,
  slug,
} from '@tests/fixtures/domain.ts';
import { noopLogger } from '@tests/fixtures/noop-logger.ts';
import { emptySkillSource, noopSkillsAdapter } from '@tests/fixtures/skills-fakes.ts';
import { noopAgentDefinitionAdapter } from '@tests/fixtures/agent-definition-fakes.ts';
import { createFakeProject, type FakeProject } from '@tests/helpers/fake-project.ts';
import { inMemorySprintRepo, inMemoryExecutionRepo, inMemoryTaskRepo } from '@tests/fixtures/in-memory-repos.ts';

export const SPRINT_BRANCH = 'ralphctl/unfinished-work';
export const SOURCE = 'src/feature.ts';
/** Refuses any commit whose tree holds the word `badstyle`. */
export const HOOK_REJECTS_BADSTYLE =
  '#!/bin/sh\ngrep -rq badstyle src && { echo "badstyle not allowed" >&2; exit 1; }\nexit 0\n';

type Signals = readonly HarnessSignal[];
type TaskRepo = ImplementDeps['taskRepo'];

export const VERIFIED: Signals = [{ type: 'task-verified', output: 'done', timestamp: FIXED_NOW }];
export const PASSED: Signals = [
  {
    type: 'evaluation',
    status: 'passed',
    dimensions: ['correctness', 'completeness', 'safety', 'consistency', 'robustness'].map((dimension) => ({
      dimension,
      passed: true,
      finding: 'ok',
    })),
    timestamp: FIXED_NOW,
  } as HarnessSignal,
];
export const QUESTION: Signals = [
  {
    type: 'task-blocked',
    reason: 'need a decision',
    blockerClass: 'missing-information',
    question: 'Which tenant owns invoices?',
    whatUnblocksMe: 'name the tenant',
    timestamp: FIXED_NOW,
  } as HarnessSignal,
];

export const killed = (): DomainError =>
  new ProcessCrashError({ entity: 'ai', state: 'exit-137', message: 'killed', signalOrExitCode: 137 });

export const append = (cwd: string, text: string): Promise<void> => fs.appendFile(join(cwd, SOURCE), text);

/** One turn of a role: what it writes into `cwd`, then its signals or the error its process died with. */
type Turn = (cwd: string, n: number, taskName: string) => Promise<Signals | DomainError>;

interface HarnessOpts {
  /** Undone by the caller's `afterEach`. */
  readonly cleanups: Array<() => Promise<void>>;
  /** Defaults to one task named `add feature`. `after` names an earlier task it depends on. */
  readonly tasks?: ReadonlyArray<{ readonly name: string; readonly after?: string }>;
  /** Files committed next to {@link SOURCE} before the sprint starts. */
  readonly files?: Readonly<Record<string, string>>;
  /** Per-module verify gates; without them the repository has the one verify script `run-verify`. */
  readonly gates?: readonly VerifyGate[];
  /** The operator already chose to run this sprint on a red baseline. */
  readonly proceedOnRedBaseline?: boolean;
  readonly parallel: boolean;
  readonly maxAttempts: number;
  readonly generate: Turn;
  readonly evaluate?: (cwd: string, n: number) => Promise<Signals | DomainError>;
  /** Whether a verify command passes on this tree. */
  readonly verifies?: (cwd: string, command: string) => Promise<boolean>;
  readonly seedTask?: (task: Task, message: string) => Task;
  readonly wrapGit?: (git: GitRunner) => GitRunner;
  readonly wrapTaskRepo?: (repo: TaskRepo) => TaskRepo;
  /** Candidates a task may sample once every other remedy failed. Off unless set. */
  readonly bestOfNCandidates?: number;
}

export interface Harness {
  readonly project: FakeProject;
  readonly task: () => Task;
  readonly tasks: () => readonly Task[];
  readonly launch: () => Promise<string>;
  /** What the last launch failed with. */
  readonly failure: () => string | undefined;
  readonly abort: () => void;
  /** Unblock the first task and answer the question about its earlier work. */
  readonly unblock: (choice: PriorWorkChoice) => Promise<void>;
  readonly prompts: readonly string[];
  readonly reviewPrompts: readonly string[];
  /** Every verify command in order, as `<command>:<green|red>`. */
  readonly verifyRuns: readonly string[];
  readonly turns: { generator: number; evaluator: number };
  readonly blockedKey: string;
  readonly retryKey: (attemptN: number) => string;
  readonly worktree: string;
  readonly sprintDir: string;
}

export const buildHarness = async (o: HarnessOpts): Promise<Harness> => {
  const project = await createFakeProject({
    seed: { '.gitignore': 'node_modules/\n', [SOURCE]: 'base\n', ...o.files },
  });
  await project.git('checkout', '-q', '-b', SPRINT_BRANCH);
  const root = await realpath(await fs.mkdtemp(join(tmpdir(), 'ralphctl-unfinished-')));
  o.cleanups.push(
    () => project.cleanup(),
    () => fs.rm(root, { recursive: true, force: true })
  );
  const sprintDir = join(root, 'sprint');
  await fs.mkdir(sprintDir, { recursive: true });
  await fs.mkdir(join(root, 'locks'), { recursive: true });

  const ticket = makeApprovedTicket({ title: 'add feature' });
  const sprint = makePlannedSprint({ tickets: [ticket] });
  const execution = setExecutionBaselineBrokenPolicy(
    setExecutionBranch(createSprintExecution({ sprintId: sprint.id }), SPRINT_BRANCH),
    o.proceedOnRedBaseline === true ? 'proceed' : undefined
  );
  const all: Task[] = [];
  for (const spec of o.tasks ?? [{ name: 'add feature' }]) {
    const dependsOn = all.filter((t) => t.name === spec.after).map((t) => t.id);
    all.push(
      makeTodoTask({
        name: spec.name,
        order: all.length + 1,
        ticketId: ticket.id,
        repositoryId: FIXED_REPOSITORY_ID,
        maxAttempts: o.maxAttempts,
        dependsOn,
      })
    );
  }
  const [base, ...others] = all;
  if (base === undefined) throw new Error('test setup: no task');
  const blockedKey = quarantineStashMessage(sprint.id, base.id);
  const store = inMemoryTaskRepo([o.seedTask?.(base, blockedKey) ?? base, ...others]);

  const prompts: string[] = [];
  const reviewPrompts: string[] = [];
  const verifyRuns: string[] = [];
  const turns = { generator: 0, evaluator: 0 };
  const taskNameOf = (signalsFile: string): string =>
    store.tasks().find((t) => signalsFile.includes(String(t.id)))?.name ?? 'unknown task';
  const provider: HeadlessAiProvider = {
    async generate(session) {
      const evaluating = session.prompt.includes('independent code reviewer');
      const cwd = String(session.cwd);
      (evaluating ? reviewPrompts : prompts).push(session.prompt);
      const outcome = evaluating
        ? await (o.evaluate ?? (async () => PASSED))(cwd, (turns.evaluator += 1))
        : await o.generate(cwd, (turns.generator += 1), taskNameOf(String(session.signalsFile)));
      if (outcome instanceof Error) return Result.error(outcome);
      const wrote = await writeJsonAtomic(String(session.signalsFile), outcome);
      if (!wrote.ok) return Result.error(wrote.error);
      return Result.ok({ signalsFile: session.signalsFile, exitCode: 0 });
    },
  };
  const shellScriptRunner: ShellScriptRunner = {
    async run(cwd, command) {
      const passed = await (o.verifies ?? (async () => true))(String(cwd), command);
      verifyRuns.push(`${command}:${passed ? 'green' : 'red'}`);
      return Result.ok({ passed, exitCode: passed ? 0 : 1, output: passed ? 'ok' : `${command} FAIL`, durationMs: 0 });
    },
  };
  const git = createGitRunner();
  const sprintRepo = inMemorySprintRepo(sprint).repo;
  const eventBus = createInMemoryEventBus();
  const deps = {
    sprintRepo,
    sprintExecutionRepo: inMemoryExecutionRepo(execution).repo,
    taskRepo: o.wrapTaskRepo?.(store.repo) ?? store.repo,
    generatorProvider: provider,
    evaluatorProvider: provider,
    templateLoader: createFsTemplateLoader(defaultTemplatesDir()),
    publishSignal: () => {},
    eventBus,
    logger: noopLogger,
    clock: () => FIXED_LATER,
    config: {
      harness: {
        maxTurns: 3,
        maxAttempts: o.maxAttempts,
        rateLimitRetries: 0,
        plateauThreshold: 2,
        correctiveRetries: 0,
        escalateOnPlateau: true,
        escalationMap: {},
        skipPreVerifyOnFreshSetup: false,
        ...(o.bestOfNCandidates !== undefined ? { bestOfNCandidates: o.bestOfNCandidates } : {}),
      },
    },
    gitRunner: o.wrapGit?.(git) ?? git,
    shellScriptRunner,
    fileLocker: createFileLocker(),
    locksRoot: absolutePath(join(root, 'locks')),
    skillsAdapter: noopSkillsAdapter,
    skillSource: emptySkillSource,
    generatorAgentDefinitionAdapter: noopAgentDefinitionAdapter,
    evaluatorAgentDefinitionAdapter: noopAgentDefinitionAdapter,
    interactive: {
      async askChoice() {
        throw new Error('no prompt expected');
      },
    },
    writeFile: createAtomicWriteFile(),
    appendFile: createAppendFile(),
    journalMutex: createFoldQueue(),
    ledgerMutex: createFoldQueue(),
  } as unknown as ImplementDeps;

  const buildElement = (): Element<ImplementCtx> => {
    const opts: CreateImplementFlowOpts = {
      sprintId: sprint.id,
      todoTasks: store.tasks().filter((t) => t.status === 'todo' || t.status === 'in_progress'),
      repositories: new Map([
        [
          FIXED_REPOSITORY_ID,
          {
            path: absolutePath(project.path),
            name: 'r',
            ...(o.gates !== undefined ? { verifyGates: o.gates } : { verifyScript: 'run-verify' }),
          },
        ],
      ]),
      generatorProviderId: 'claude-code',
      generatorModel: 'claude-opus-4-8',
      evaluatorProviderId: 'claude-code',
      evaluatorModel: 'claude-opus-4-8',
      progressFile: absolutePath(join(sprintDir, 'progress.md')),
      sprintDir: absolutePath(sprintDir),
      memoryRoot: absolutePath(join(root, 'memory')),
      projectId: 'p',
      projectSlug: slug('p'),
      dirtyTreePolicy: 'cancel',
    };
    if (!o.parallel) return createImplementFlow(deps, opts);
    const plan = planImplementWaves(deps, opts);
    if (!plan.ok) throw new Error('test setup: no wave plan');
    return createParallelImplementElement(plan.value, {
      fileLocker: deps.fileLocker,
      locksRoot: deps.locksRoot,
      eventBus,
      maxConcurrency: 2,
      sessionId: () => 'r',
      buildWaves: () =>
        buildWaveBranches(
          { implement: deps, eventBus, foldQueue: createFoldQueue() },
          opts,
          plan.value.waves,
          buildAttemptReadConfig(deps.config.harness)
        ),
    });
  };

  let current: { abort(): void } | undefined;
  let failure: string | undefined;
  const task = (): Task => store.tasks()[0]!;
  return {
    project,
    task,
    tasks: () => store.tasks(),
    failure: () => failure,
    verifyRuns,
    launch: async () => {
      failure = undefined;
      const runner = createRunner<ImplementCtx>({
        id: 'r',
        element: buildElement(),
        initialCtx: { sprintId: sprint.id },
      });
      current = runner;
      runner.subscribe((event) => {
        if (event.type === 'failed') failure = event.error.message;
      });
      await runner.start();
      return runner.status;
    },
    abort: () => current?.abort(),
    unblock: async (choice) => {
      const pointer = task().quarantinedDiff;
      if (pointer === undefined) throw new Error('test setup: the task points at no earlier work');
      const revived = await unblockTaskUseCase({
        task: task(),
        sprintId: sprint.id,
        taskRepo: store.repo,
        sprintRepo,
        clock: () => FIXED_NOW,
        logger: noopLogger,
        priorWork: { choice, stashMessage: pointer.stashMessage },
      });
      if (!revived.ok) throw revived.error;
    },
    prompts,
    reviewPrompts,
    turns,
    blockedKey,
    retryKey: (n) => retryStashMessage(sprint.id, base.id, n),
    worktree: String(worktreePathFor(absolutePath(sprintDir), base.id)),
    sprintDir,
  };
};

/** Stash messages, newest first, without git's `On <branch>: ` prefix. */
export const stashed = async (p: FakeProject): Promise<string[]> =>
  (await p.git('stash', 'list', '--format=%s'))
    .split('\n')
    .filter((l) => l.length > 0)
    .map((l) => l.replace(/^On [^:]+: /, ''));

export const commitsOnBranch = async (p: FakeProject): Promise<number> =>
  Number((await p.git('rev-list', '--count', SPRINT_BRANCH)).trim()) - 1;

export const committedSource = (p: FakeProject): Promise<string> => p.git('show', `${SPRINT_BRANCH}:${SOURCE}`);

export const treeStatus = async (p: FakeProject): Promise<string> => (await p.git('status', '--porcelain')).trim();

export const worktreeCount = async (p: FakeProject): Promise<number> =>
  (await p.git('worktree', 'list')).split('\n').filter((l) => l.length > 0).length;

export const installHook = async (p: FakeProject, body: string): Promise<void> => {
  const hooks = join(p.path, '.git', 'test-hooks');
  await fs.mkdir(hooks, { recursive: true });
  await fs.writeFile(join(hooks, 'pre-commit'), body, { mode: 0o755 });
  await p.git('config', 'core.hooksPath', hooks);
};
