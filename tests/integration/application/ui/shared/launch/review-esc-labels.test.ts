/** Esc on these questions answers them and the run goes on, so the footer must not say "cancel run". */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { launchIdeate } from '@src/application/ui/shared/launch/ideate.ts';
import { launchPlan } from '@src/application/ui/shared/launch/plan.ts';
import { launchRefine } from '@src/application/ui/shared/launch/refine.ts';
import type { LaunchContext } from '@src/application/ui/shared/launch/context.ts';
import type { LaunchResult } from '@src/application/ui/shared/launcher.ts';
import { createInkInteractivePrompt } from '@src/application/ui/tui/prompts/ink-interactive-prompt.ts';
import { createPromptQueue, type PromptQueue } from '@src/application/ui/tui/prompts/prompt-queue.ts';
import { DEFAULT_SETTINGS } from '@src/business/settings/defaults.ts';
import type { InteractivePrompt } from '@src/business/interactive/prompt.ts';
import { Result } from '@src/domain/result.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { makeDraftSprint, makePendingTicket, makeProject } from '@tests/fixtures/domain.ts';
import { makeTmpRoot } from '@tests/fixtures/tmp-root.ts';

type Review = (...args: readonly unknown[]) => Promise<{ readonly accept: boolean }>;

const captured = vi.hoisted(() => ({ review: undefined as unknown }));
const captureReview = vi.hoisted(() => (deps: { readonly reviewBeforeApprove?: unknown }) => {
  captured.review = deps.reviewBeforeApprove;
  return { name: 'stub', execute: async () => undefined };
});

vi.mock('@src/application/ui/shared/launch/check-cli.ts', () => ({ checkCli: async () => undefined }));
vi.mock('@src/application/flows/refine/flow.ts', () => ({ createRefineFlow: captureReview }));
vi.mock('@src/application/flows/plan/flow.ts', () => ({ createPlanFlow: captureReview }));
vi.mock('@src/application/flows/ideate/flow.ts', () => ({ createIdeateFlow: captureReview }));

describe('approval questions inside a run', () => {
  let tmp: { root: AbsolutePath; cleanup: () => Promise<void> };
  let queue: PromptQueue;

  beforeEach(async () => {
    tmp = await makeTmpRoot();
    queue = createPromptQueue();
  });
  afterEach(async () => tmp.cleanup());

  const reviewOf = async (launch: (ctx: LaunchContext) => Promise<LaunchResult>): Promise<Review> => {
    const real = createInkInteractivePrompt(queue);
    // Ideate asks for its title and text before the run exists; those answers are not under test.
    const interactive: InteractivePrompt = { ...real, askText: async () => Result.ok('an idea') };
    const project = makeProject();
    const launched = await launch({
      deps: { app: {}, storage: { dataRoot: tmp.root, memoryRoot: tmp.root }, interactive },
      snapshot: { project, sprint: makeDraftSprint() },
      extras: {},
      settings: DEFAULT_SETTINGS,
      cwd: tmp.root,
      sessionId: () => 'run-1',
      bridge: (runner: unknown) => runner,
    } as unknown as LaunchContext);
    if (!launched.ok) throw new Error(launched.reason);
    return captured.review as Review;
  };

  it('refine: esc rejects at the question and goes back from the editor', async () => {
    const review = await reviewOf(launchRefine);
    const answer = review('the body', makePendingTicket());
    expect(queue.head?.escLabel).toBe('reject');

    queue.resolveHead('edit');
    await vi.waitFor(() => expect(queue.head?.kind).toBe('textarea'));
    expect(queue.head?.escLabel).toBe('back');

    queue.rejectHead(new Error('esc'));
    await vi.waitFor(() => expect(queue.head?.kind).toBe('choice'));
    queue.rejectHead(new Error('esc'));
    expect(await answer).toEqual({ accept: false });
  });

  it('plan: esc rejects the plan', async () => {
    const answer = (await reviewOf(launchPlan))([], makeDraftSprint(), []);
    expect(queue.head?.escLabel).toBe('reject');
    queue.rejectHead(new Error('esc'));
    expect(await answer).toEqual({ accept: false });
  });

  it('ideate: esc rejects the proposal', async () => {
    const answer = (await reviewOf(launchIdeate))('requirements', [], []);
    expect(queue.head?.escLabel).toBe('reject');
    queue.rejectHead(new Error('esc'));
    expect(await answer).toEqual({ accept: false });
  });
});
