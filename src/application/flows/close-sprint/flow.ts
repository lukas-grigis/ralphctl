import type { Element } from '@src/application/chain/element.ts';
import { sequential } from '@src/application/chain/build/sequential.ts';
import { guard } from '@src/application/chain/build/guard.ts';
import { withRepoLock } from '@src/application/flows/_shared/with-repo-lock.ts';
import { loadAndAssertSprintSubChain } from '@src/application/flows/_shared/sprint/load-and-assert-sprint.ts';
import { transitionSprintToDoneLeaf } from '@src/application/flows/_shared/sprint/transition-to-done.ts';
import { appendJournalSeparatorLeaf } from '@src/application/flows/_shared/progress/append-journal-separator.ts';
import { distillSteps } from '@src/application/flows/_shared/memory/offer-distill.ts';
import { refreshMemoryMirrorLeaf } from '@src/application/flows/_shared/memory/refresh-memory-mirror.ts';
import { loadTasksLeaf } from '@src/application/flows/_shared/task/load.ts';
import { confirmBlockedTasksLeaf } from '@src/application/flows/_shared/task/confirm-blocked-tasks.ts';
import type { CloseSprintCtx } from '@src/application/flows/close-sprint/ctx.ts';
import type { CloseSprintDeps } from '@src/application/flows/close-sprint/deps.ts';

/**
 * Build the close-sprint chain — the explicit one-shot path for marking a sprint `done` after
 * implement + PR.
 *
 *   with-repo-lock(sequential('close-sprint', [   // sprint-dir lock, same key as implement / review
 *     load-and-assert-sprint(['review']),     // refuses any other status
 *     load-tasks,                             // opt-in; feeds the blocked-task gate below
 *     guard(has-blocked-task, confirm-blocked-tasks),  // opt-in; names blocked tasks, confirms
 *     refresh-memory-mirror,                  // always-on; durable narrative-tier (learnings.md) refresh
 *     offer-distill,                          // asks, only when learnings are unpromoted
 *     distill-learnings-step,                 // opt-in; runs while sprint still `review`
 *     transition-sprint-to-done,              // review → done; persists internally
 *   ]))
 *
 * Pairs with the review flow — the user picks whichever fits the moment:
 *  - `review` for iterative feedback rounds; transitions to `done` automatically when the
 *    user submits an empty round.
 *  - `close-sprint` for the "I'm done; close it" shortcut (no AI loop, no feedback).
 *
 * The `loadAndAssertSprintSubChain` whitelist rejects sprints not in `review`, so a stray
 * close on a `planned` / `active` sprint fails fast with `InvalidStateError`. Persistence
 * is internal to `transitionSprintToDoneUseCase`; no separate save leaf is needed downstream.
 *
 * The whole chain runs under the sprint-dir lock implement, review and unblock hold, so the `review`
 * assert re-reads the sprint after any live run has released it and none of those writes it
 * meanwhile. Ticket writers (publish / link) take only the sprint's update lock, so the transition
 * is a locked update of the on-disk sprint and their edits survive the close.
 *
 * `sprintId` enters via the runner's `initialCtx` (matching how `remove-ticket` is launched);
 * no opts bag is needed at the factory boundary.
 *
 * The blocked-task gate, memory-mirror refresh, and distill step all run BEFORE the transition
 * so the sprint is still `review` while they work — a mid-step abort (including a declined
 * blocked-task confirm) leaves it un-closed and re-runnable. The gate is confirm-and-proceed,
 * never a refusal: it only ever fires when `ctx.tasks` (loaded by `load-tasks`, immediately
 * before it) contains a `blocked` entry, and confirming falls through to close as normal — an
 * operator descoping the remainder is a legitimate call. The mirror refresh is ALWAYS-ON when
 * wired (it only reads the ledger + rewrites the derived `learnings.md`, independent of the
 * distill opt-in); the distill step is gated — when `offer-distill` got a no, or found nothing to
 * offer (`distillRequested === false`), its inner `distill-gate` guard skips the body. When
 * `deps.blockedTasksGate` / `deps.distill` / `deps.memoryMirror` are absent the respective
 * step is omitted entirely (the CLI close path omits `blockedTasksGate` — see `deps.ts`).
 */
const closeSprintChain = (deps: CloseSprintDeps): Element<CloseSprintCtx> =>
  sequential<CloseSprintCtx>('close-sprint', [
    loadAndAssertSprintSubChain<CloseSprintCtx>({ sprintRepo: deps.sprintRepo }, ['review']),
    ...(deps.blockedTasksGate !== undefined
      ? [
          loadTasksLeaf<CloseSprintCtx>({ taskRepo: deps.blockedTasksGate.taskRepo }),
          guard<CloseSprintCtx>(
            'confirm-blocked-tasks-gate',
            (ctx) => (ctx.tasks ?? []).some((t) => t.status === 'blocked'),
            confirmBlockedTasksLeaf<CloseSprintCtx>({ interactive: deps.blockedTasksGate.interactive })
          ),
        ]
      : []),
    ...(deps.memoryMirror !== undefined
      ? [
          refreshMemoryMirrorLeaf<CloseSprintCtx>(
            { writeFile: deps.memoryMirror.writeFile, logger: deps.logger },
            { memoryRoot: deps.memoryMirror.memoryRoot, projectId: deps.memoryMirror.projectId }
          ),
        ]
      : []),
    ...distillSteps<CloseSprintCtx>(deps.distill),
    transitionSprintToDoneLeaf<CloseSprintCtx>({ sprintRepo: deps.sprintRepo, clock: deps.clock, logger: deps.logger }),
    appendJournalSeparatorLeaf<CloseSprintCtx>(
      { appendFile: deps.appendFile, writeFile: deps.writeFile, clock: deps.clock, logger: deps.logger },
      { progressFile: deps.progressFile, status: 'closed', name: 'progress-journal-close' }
    ),
  ]);

export const createCloseSprintFlow = (deps: CloseSprintDeps): Element<CloseSprintCtx> =>
  withRepoLock<CloseSprintCtx>(
    {
      fileLocker: deps.fileLocker,
      locksRoot: deps.locksRoot,
      worktreePath: deps.sprintDir,
      eventBus: deps.eventBus,
      purpose: 'close-sprint',
    },
    closeSprintChain(deps)
  );
