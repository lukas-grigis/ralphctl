import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { IsoTimestamp } from '@src/domain/value/iso-timestamp.ts';
import type { Element } from '@src/application/chain/element.ts';
import { guard } from '@src/application/chain/build/guard.ts';
import { loop } from '@src/application/chain/build/loop.ts';
import { sequential } from '@src/application/chain/build/sequential.ts';
import { createPublishSignal } from '@src/application/flows/_shared/publish-signal.ts';
import { withRepoLock } from '@src/application/flows/_shared/with-repo-lock.ts';
import { loadAndAssertSprintSubChain } from '@src/application/flows/_shared/sprint/load-and-assert-sprint.ts';
import { loadTasksLeaf } from '@src/application/flows/_shared/task/load.ts';
import { confirmBlockedTasksLeaf } from '@src/application/flows/_shared/task/confirm-blocked-tasks.ts';
import type { ReviewCtx } from '@src/application/flows/review/ctx.ts';
import type { ReviewDeps } from '@src/application/flows/review/deps.ts';
import { ensureFeedbackFileLeaf } from '@src/application/flows/review/leaves/ensure-feedback-file.ts';
import { reviewRoundLeaf } from '@src/application/flows/review/leaves/review-round.ts';
import { transitionSprintToDoneLeaf } from '@src/application/flows/_shared/sprint/transition-to-done.ts';
import { appendJournalSeparatorLeaf } from '@src/application/flows/_shared/progress/append-journal-separator.ts';
import { distillSteps } from '@src/application/flows/_shared/memory/offer-distill.ts';

const DEFAULT_MAX_ROUNDS = 50;

export interface CreateReviewFlowOpts {
  readonly sprintId: SprintId;
  /**
   * Per-sprint directory — the cross-process lock key (`<dataRoot>/sprints/<id>/`). Review commits
   * to the sprint branch and runs verify, so it holds the SAME `withRepoLock` key the implement
   * flow uses, making an implement run and a review run of one sprint mutually exclude.
   */
  readonly sprintDir: AbsolutePath;
  /**
   * Parent dir for per-round AI session forensics — `<sprintDir>/review/`. The per-round
   * leaf materialises `round-<N>/` subfolders here. The AI session's cwd is the per-round
   * dir; every sprint-affected repo is mounted via `additionalRoots`. Mirrors plan's
   * symmetric multi-repo pattern; replaces the single `cwd` field whose pre-fix behaviour
   * blinded the AI to non-first repos on multi-repo sprints.
   */
  readonly reviewRoot: AbsolutePath;
  /**
   * Single repo working tree the harness commits / runs verify in. Distinct from the AI
   * session's cwd. The launcher picks the first sprint-affected repo — review still works
   * against the sprint branch in one repo today (multi-repo commit / verify is a separate
   * concern).
   */
  readonly commitCwd: AbsolutePath;
  /** Every sprint-affected repository (absolute path) — mounted as AI `additionalRoots`. */
  readonly additionalRoots: readonly AbsolutePath[];
  /** Pre-rendered `{{REPOSITORIES}}` Markdown block for the apply-feedback prompt. */
  readonly repositoriesBlock: string;
  readonly feedbackFile: AbsolutePath;
  readonly progressFile?: AbsolutePath;
  readonly verifyScript?: string;
  /** Safety cap on rounds; production runs hit this only on a UI bug. Default 50. */
  readonly maxRounds?: number;
}

/**
 * Build the review chain.
 *
 *   sequential('review', [
 *     load-and-assert-sprint(['review']),
 *     ensure-feedback-file,
 *     loop('review-loop', review-round, { shouldStop: ctx.lastReviewExit !== undefined }),
 *     guard('review-settled', ctx.lastReviewExit === 'terminated', sequential('review-settle', [
 *       load-tasks,                             // feeds the blocked-task gate below
 *       guard('confirm-blocked-tasks-gate', has-blocked-task, confirm-blocked-tasks),
 *       offer-distill,                          // asks, only when learnings are unpromoted
 *       distill-learnings-step,                 // opt-in; runs on the auto-done path
 *       transition-sprint-to-done,
 *       append-journal-separator,               // records the close in progress.md
 *     ])),
 *   ])
 *
 * The review chain assumes the implement chain has already run (sprint is in `review`). The
 * `loadAndAssertSprintSubChain` whitelist enforces that — running review on a `planned`
 * sprint fails fast.
 *
 * Review's auto-done path (empty / repeat feedback round → `lastReviewExit === 'terminated'`) is the OTHER
 * door to `done`, alongside the explicit close-sprint flow — a sprint's blocked tasks must not
 * close in silence through either one. `load-tasks` + the `confirm-blocked-tasks-gate` guard are
 * the SAME composition close-sprint uses (`confirmBlockedTasksLeaf` from
 * `_shared/task/confirm-blocked-tasks.ts`, generic over any ctx carrying `tasks`): the guard only
 * fires when `ctx.tasks` contains a `blocked` entry, and the gate is confirm-and-proceed, never a
 * refusal — confirming falls through to close as normal, declining raises an `AbortError` that
 * stops the chain before the transition leaf runs (sprint stays `review`, re-runnable). The
 * `append-journal-separator` leaf at the end records the closing transition in `progress.md`,
 * mirroring close-sprint's own closing record — omitted when `opts.progressFile` is absent.
 *
 * The distill step sits BEFORE the transition so it runs while the sprint is still `review`
 * (re-runnable on a mid-distill abort) and on the SAME auto-done path the empty-round termination
 * takes. `offer-distill` asks right before it, once the feedback is done, and answers "no" on its
 * own when every learning is already promoted. When the answer is no (`distillRequested === false`)
 * the inner `distill-gate` guard skips the body; when `deps.distill` is absent both are omitted.
 *
 * Every settle step is wrapped in a `review-settled` guard on `ctx.lastReviewExit === 'terminated'`;
 * an esc-cancelled round (`aborted`) skips them all, so nothing is confirmed, distilled or journaled.
 * The loop can also exit via its `shouldContinue` round cap (`i <= maxRounds`) — a fail-safe for a
 * UI bug that would otherwise re-enter the round forever. On THAT exit `lastReviewExit` is still
 * undefined (no human terminal decision was reached), so the guard skips all settle steps and the
 * sprint stays in `review` with a visible `skipped` trace entry. The cap exit also publishes a warn
 * banner from inside `shouldContinue` (off-trace, so the happy path stays clean) explaining WHY the
 * sprint stayed in `review`. The human end-of-sprint decision stays the only path to `done`, and
 * re-running review resumes cleanly because the status never moved.
 */
export const createReviewFlow = (deps: ReviewDeps, opts: CreateReviewFlowOpts): Element<ReviewCtx> => {
  const maxRounds = opts.maxRounds ?? DEFAULT_MAX_ROUNDS;
  const reviewRound = reviewRoundLeaf(
    {
      interactive: deps.interactive,
      provider: deps.provider,
      templateLoader: deps.templateLoader,
      publishSignal: createPublishSignal(deps.eventBus, 'review-round'),
      eventBus: deps.eventBus,
      logger: deps.logger,
      clock: deps.clock,
      gitRunner: deps.gitRunner,
      shellScriptRunner: deps.shellScriptRunner,
      appendFile: deps.appendFile,
      model: deps.model,
      ...(deps.effort !== undefined ? { effort: deps.effort } : {}),
    },
    {
      reviewRoot: opts.reviewRoot,
      commitCwd: opts.commitCwd,
      additionalRoots: opts.additionalRoots,
      repositoriesBlock: opts.repositoriesBlock,
      ...(opts.verifyScript !== undefined ? { verifyScript: opts.verifyScript } : {}),
    }
  );

  const chain = sequential<ReviewCtx>('review', [
    loadAndAssertSprintSubChain<ReviewCtx>({ sprintRepo: deps.sprintRepo }, ['review']),
    ensureFeedbackFileLeaf(opts.feedbackFile),
    loop<ReviewCtx>('review-loop', reviewRound, {
      // Pre-iteration round cap. `i > maxRounds` exits the loop without running another round.
      // When the cap is the reason we stop — no human terminal decision reached, `lastReviewExit`
      // still undefined — publish a warn banner from HERE so the operator knows WHY the sprint
      // stayed in 'review'. Emitting from `shouldContinue` keeps the banner OFF the trace: a
      // normal terminal exit makes `shouldStop` fire first, so this branch is never reached on
      // the happy path and the trace stays clean. Re-running review resumes cleanly (status never
      // moved).
      shouldContinue: (ctx, i) => {
        if (i <= maxRounds) return true;
        if (ctx.lastReviewExit === undefined) {
          deps.eventBus.publish({
            type: 'banner-show',
            id: 'review-cap-exhausted',
            tier: 'warn',
            message: `Review round cap (${maxRounds}) reached — sprint remains in 'review'. Re-run the review flow to continue.`,
            at: IsoTimestamp.now(),
          });
        }
        return false;
      },
      shouldStop: (ctx) => ctx.lastReviewExit !== undefined,
      label: 'Review round',
    }),
    // Only settle the sprint to `done` on the human terminal decision (an empty / repeat round →
    // `terminated`). A round-cap exit (undefined) or an esc cancel (`aborted`) skips every settle
    // step (a visible `skipped` trace entry), so neither closes the sprint or journals a close.
    guard<ReviewCtx>(
      'review-settled',
      (ctx) => ctx.lastReviewExit === 'terminated',
      sequential<ReviewCtx>('review-settle', [
        // Same blocked-task gate close-sprint runs before its own transition — review's auto-done
        // path is the other door to `done` and must not close a sprint's blocked work in silence.
        // `loadTasksLeaf` / `confirmBlockedTasksLeaf` are the generic shared leaves close-sprint
        // also composes; only the confirm fires, and only when a `blocked` task exists.
        loadTasksLeaf<ReviewCtx>({ taskRepo: deps.taskRepo }),
        guard<ReviewCtx>(
          'confirm-blocked-tasks-gate',
          (ctx) => (ctx.tasks ?? []).some((t) => t.status === 'blocked'),
          confirmBlockedTasksLeaf<ReviewCtx>({ interactive: deps.interactive })
        ),
        ...distillSteps<ReviewCtx>(deps.distill),
        transitionSprintToDoneLeaf<ReviewCtx>({ sprintRepo: deps.sprintRepo, clock: deps.clock, logger: deps.logger }),
        // Records the closing transition in progress.md — mirrors close-sprint's own closing
        // journal entry. Omitted when the launcher didn't resolve a progress file (defensive;
        // every real caller supplies one).
        ...(opts.progressFile !== undefined
          ? [
              appendJournalSeparatorLeaf<ReviewCtx>(
                { appendFile: deps.appendFile, writeFile: deps.writeFile, clock: deps.clock, logger: deps.logger },
                { progressFile: opts.progressFile, status: 'closed', name: 'progress-journal-close' }
              ),
            ]
          : []),
      ])
    ),
  ]);

  // Hold the cross-process repo lock for the whole review run — keyed on the sprint dir, the SAME
  // key the implement flow uses, so a review and an implement of one sprint mutually exclude
  // (review commits to the sprint branch). Mirrors the serial implement path's wrapping.
  return withRepoLock<ReviewCtx>(
    {
      fileLocker: deps.fileLocker,
      locksRoot: deps.locksRoot,
      worktreePath: opts.sprintDir,
      eventBus: deps.eventBus,
      purpose: 'review',
    },
    chain
  );
};
