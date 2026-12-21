import type { Sprint } from '@src/domain/entity/sprint.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import type { Task } from '@src/domain/entity/task.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import type { FeedbackRound } from '@src/business/feedback/md-parser.ts';
import type { ReviewRoundExit } from '@src/business/feedback/run-review-round.ts';

/**
 * Context flowing through the review chain. The per-round leaf threads `previousRound` between
 * iterations so the next round's termination check can compare bodies, and writes
 * `lastReviewExit` when a terminal condition is reached so the surrounding `loop` exits.
 */
export interface ReviewCtx {
  readonly sprintId: SprintId;
  readonly sprint?: Sprint;
  readonly feedbackFile?: AbsolutePath;
  readonly progressFile?: AbsolutePath;
  /** Set when the user aborts (editor non-zero exit), the AI self-blocks, or the tree is dirty — transition-to-done skips. */
  readonly aborted?: boolean;
  /** Number of rounds processed (informational; surfaced in logs). */
  readonly roundsApplied?: number;
  /** Latest parsed round; threaded between loop iterations for the next termination check. */
  readonly previousRound?: FeedbackRound;
  /** The previous round's swallowed commit failure; the next round's clean-tree preflight quotes it. */
  readonly lastCommitError?: string | undefined;
  /** Terminal exit set by the per-round leaf; the loop's `shouldStop` reads this. */
  readonly lastReviewExit?: ReviewRoundExit;
  /**
   * Opt-in gate; starts `false`, set by the in-chain `offer-distill` leaf. The pre-transition distill step
   * reads it via the shared `DistillRequestedCtx` shape so review's AUTO-DONE path (empty round →
   * transition) distils the same way an explicit close does. This is the ONLY field
   * the distill composition adds — the self-contained sub-chain carries its own ctx internally.
   */
  readonly distillRequested: boolean;
  /**
   * The sprint's full task set, filled by `load-tasks` immediately before the blocked-task
   * confirm gate in `review-settle` — `confirmBlockedTasksLeaf` reads it to find any `blocked`
   * entries before the auto-done transition runs. Mirrors close-sprint's own `ctx.tasks` field.
   */
  readonly tasks?: readonly Task[] | undefined;
}
