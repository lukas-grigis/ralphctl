# RalphCTL — Acceptance Criteria

Testable acceptance criteria, current as of the latest release. Read on demand — this file is not auto-imported into every
Claude session. Source of truth for narrative constraints lives elsewhere; pointers below.

| For…                              | Read…                                  |
| --------------------------------- | -------------------------------------- |
| Architectural constraints         | [CLAUDE.md](../../CLAUDE.md)           |
| Module layout, data models, ports | [ARCHITECTURE.md](./ARCHITECTURE.md)   |
| Chain framework primitives        | [KERNEL-DESIGN.md](./KERNEL-DESIGN.md) |
| TUI design tokens / components    | [DESIGN-SYSTEM.md](./DESIGN-SYSTEM.md) |

This document is the testable, checkbox-shaped fence. When work lands that ticks one of these criteria, mark
it done; when a behaviour regresses, untick it.

## Foundations

- [x] **Clean Architecture layering** — see [CLAUDE.md § Architecture Constraints](../../CLAUDE.md). Acceptance:
      ESLint `no-restricted-imports` passes, `pnpm typecheck` is green.
- [x] **No `class` outside `src/domain/value/error/`** — ESLint asserts.
- [x] **No barrel files anywhere under `src/`** — `export *` blocked by ESLint.
- [x] **Sibling-isolation rules** — each per-tool / per-variant adapter directory under
      `integration/ai/<concept>/` is independent; cross-sibling access goes through `_engine/`. Same applies to
      `business/<module>/` and `application/flows/<flow>/`.
- [x] **Chain framework primitives** — see [KERNEL-DESIGN.md](./KERNEL-DESIGN.md). Acceptance: every primitive
      (`leaf` / `sequential` / `loop` / `guard`) has unit tests in isolation; every flow definition has a
      step-order integration test asserting `trace.map(s => s.elementName)` for happy + failure paths.
- [x] **Use cases are functions** — every business operation returns `Result<T, DomainError>`; each has a unit
      test against fake ports. No `this`; no class instances.
- [x] **Composition root via `wire()`** — `wire(opts)` is pure (no filesystem / `os` touch); tests build
      `AppDeps` via `storagePathsFromRoot(tmpDir)` so no test ever writes to `~/.ralphctl/`.
- [x] **Per-aggregate repositories** — `Project`, `Sprint`, `Task`, `Settings` each own a directory under
      `domain/repository/<aggregate>/`; `SprintExecution`'s repository lives alongside Sprint at
      `domain/repository/sprint/sprint-execution-repository.ts`. Business code consumes slim sub-ports from
      `domain/repository/_base/`, not composite `*Repository` types.
- [x] **Result types** — `Result<T, E>` imported only from `@src/domain/result.ts`; ESLint blocks direct
      `typescript-result` imports.
- [x] **Storage paths** — `resolveStoragePaths` honours `RALPHCTL_HOME`; on-disk layout is
      `<root>/{config,data,state}/…`. Per-sprint directory contains `sprint.json` + `execution.json` +
      `tasks.json` + `progress.md` + per-flow sandbox folders. `events.ndjson` lands here too when
      `RALPHCTL_DEBUG_TRACE=1` (opt-in debug sink, no-op otherwise).
- [x] **Cross-process repo lock** — `<stateRoot>/locks/repo-<hash>.lock/` (lock directory, sha1 of the sprint dir path)
      blocks two ralphctl processes from racing the same sprint. Both implement and review key on the sprint dir, so they
      mutually exclude. A **heartbeat** keeps a live holder's lock perpetually fresh — stale-takeover fires only after a
      crashed holder's mtime passes `DEFAULT_STALE_AFTER_MS` (30s, clamped 2000ms..1h) — not env-configurable. A
      compromised lock aborts the in-flight run as an `AbortError`.
- [x] **`@public` JSDoc tag whitelist** — `pnpm deadcode` exits 0 on a clean tree; symbols intentionally kept
      after dead-code cleanup are tagged `@public`.

## Observability

- [x] **EventBus** — one bus per `wire()` call; bus state isolates between app instances. AppEvent variants:
      `ChainStarted`, `ChainStepStarted`, `ChainStepCompleted`, `ChainStepFailed`, `ChainCompleted`,
      `ChainFailed`, `ChainAborted`, `TaskAttemptStarted`, `TaskAttemptEvaluated`, `TaskRoundStarted`,
      `FeedbackRoundApplied`, `TokenUsageEvent`, `BannerShowEvent`, `BannerClearEvent`,
      `MemoryPressureEvent`, `ChainLogDegradedEvent`, `AiSignalEvent`, `ModelEscalatedEvent`,
      `TaskBlockedEvent`, `LogEvent`. `TaskBlockedEvent` is published once by `settleAttemptUseCase`
      the moment a task settles `blocked`; `notification-subscriber.ts` classifies it `attention`,
      raising the operator banner / OS notification.
- [x] **Logger** — `createEventBusLogger({ eventBus, clock })` is the only `Logger` factory; every
      `logger.info(...)` publishes a `LogEvent`. The log floor is `settings.logging.level` (default `info`),
      applied by the bus → logger consumer via `createLogLevelGate` / `passesLogLevel` — not an env var.
- [x] **Optional events.ndjson** — opt-in via `RALPHCTL_DEBUG_TRACE=1`. When enabled, every `Implement` (and
      other long-running) chain run appends its trace to `<sprintDir>/events.ndjson`, bracketed by
      `=== chain-run <id> <flowId> started <iso> ===` / `… completed/failed/aborted …` delimiters.
      Survives TUI exit; `tail -f`-friendly. Bounded in-memory drain queue with drop-newer back-pressure
      so the sink cannot OOM. Default factory is no-op; harness state never reads from events.ndjson.
- [x] **Session scoping** — `AsyncLocalStorage` tags every log / signal emission with the owning chain's
      session id. Outside any chain, `currentSessionId()` returns `undefined`.
- [x] **Harness signals** — `HarnessSignal` discriminated union exhaustiveness enforced at the compiler
      level; one Zod schema per kind under `integration/ai/contract/_engine/signals/<kind>/schema.ts`;
      `validateSignalsFile` rejects unknown shapes with a precise hint.
- [x] **Harness-owned output writes** — `progress.md` (append-only journal — header at creation, one section
      appended per settled attempt), per-round `prompt.md` and `outcome.md`, and `tasks.json` are written by
      the harness, never by the AI. Atomic writes use the `WriteFile` port; `FileLocker` guards cross-process safety.

## Flow registry

- [x] **Single registry** — `src/application/registry.ts` lists every user-launchable flow. Adding a flow is
      one append to `flowRegistry`. The CLI command builder, TUI menu, and launch logic all consume from the
      same array.
- [x] **Trigger predicates** — each `FlowManifest.triggers` declares pre-launch readiness conditions
      (`requiresProject`, `currentSprintStatus`, `minPendingTickets`, `minApprovedTickets`,
      `minResumableTasks`). TUI menu disables and explains unmet triggers. Blocked tasks never gate
      `close-sprint` — closing with blocked work is a confirm, never a refusal, and its launcher names
      the blocked tasks in that confirm. The `minResumableTasks` failure sentence also branches on an
      optional `blockedTaskCount` input — "every remaining task is blocked, unblock one" instead of the
      generic "run Plan first" when that is why the count is zero.

## Sprint lifecycle

Status flow: `draft → planned → active → review → done`, plus two recovery edges — `review → active`
and `done → review` — that keep `done` from being a genuine dead end for the operator. See
`WORKFLOWS.md` for the full recovery-path walk-through.

- [x] **`draft → planned`** — the `plan` flow generates `tasks.json` and transitions the sprint to `planned`.
- [x] **`planned → active`** — `implement` activates a `planned` sprint on first launch; an already-`active`
      sprint passes through idempotently.
- [x] **`active → review`** — `implement` transitions the sprint to `review` once every task has settled
      (`done` or `blocked`) AND at least one task settled `done`. An all-blocked run stays `active`
      (`shouldTransitionToReview` in `implement/flow.ts`).
- [x] **`review → done`** — reached from two doors: `sprint close <id>` (CLI) / the close-sprint flow
      (TUI), and the review flow's own auto-done path (empty / repeat feedback round) — both accept
      only `review`-status sprints. Both now load the sprint's tasks first and, if any are `blocked`,
      confirm before transitioning, naming them (`confirmBlockedTasksLeaf`) — confirm-and-proceed,
      never a refusal. The CLI close command has no `InteractivePrompt` to drive that in-chain gate,
      so it runs an equivalent confirm of its own (`-y`/`--yes` to skip).
- [x] **`review → active`** (recovery) — unblocking a `blocked` task on a `review` sprint reopens it
      to `active` (`revertSprintToActive`), re-arming the implement gate so the revived task is
      picked up on the next launch.
- [x] **`done → review`** (recovery) — `reopenDoneSprint` (`domain/entity/sprint.ts`) is the one
      deliberate exit from an otherwise-terminal `done`. Reached automatically as the first hop of
      `unblockTaskUseCase`'s own reopen when the unblocked task's sprint is `done` (chaining straight
      into the `review → active` step above), or explicitly via `ralphctl sprint reopen <id>`
      (idempotent — an already-`review` sprint reports "nothing to reopen" rather than erroring). Both
      paths enforce the single-active-per-project invariant: the explicit CLI path fails with the
      `ConflictError` from `assertNoActivePeer`, and the automatic hop calls that same `assertNoActivePeer` and stays
      best-effort about the result — the task is still revived, the sprint stays `done`, and the
      conflict rides out on `UnblockTaskOutput.sprintReopenConflict` so the CLI can name the peer
      holding the project and the `sprint close` that releases it.
- [x] **No `task add / edit / remove`** — bulk task mutation outside the planner is intentional. The CLI
      task surface is read-only plus the single recovery action `task unblock` (blocked → todo); there is no
      `task add` / `task edit` / `task remove`.
- [x] **`sprint refine` / `plan` / `ideate` are draft-only** — running them on an active or later sprint is a
      precondition failure.

## Two-Phase Planning

- [x] **Refine** (`refine` chain, TUI) — per-ticket HITL clarification; implementation-agnostic (no repo
      exploration); asks up to three outcome questions first (outcome, signal, assumption — each skipped when
      already answered) and writes `## Outcome` / `## Assumptions` into the requirements, with unknowns kept as
      `Open question:` bullets; ticket status flips `pending → approved`.
- [x] **Plan** (`plan` chain, TUI) — requires all tickets `approved` (`planSprint` rejects any `pending`
      ticket); the project's configured repositories (`project.repositories`, absolute paths) are mounted as
      equal `--add-dir` sources and the AI assigns each task an absolute `projectPath`; AI generates
      `tasks.json` atomically (`writeJsonAtomic`).
- [x] **Ideate** (`ideate` chain, TUI) — combines refine + plan in one session for low-stakes tickets;
      transitions the sprint `draft → planned` after the plan phase, making the Implement flow reachable.
- [x] **Draft re-plan** — running `plan` on a draft sprint that already has tasks lets the AI see the existing
      tasks; the new plan atomically replaces the old one after user confirmation.

## Implement flow

- [x] **Dependency-ordered execution with opt-in parallelism** — tasks are scheduled by `scheduleIntoWaves`
      (topological Kahn's-by-level over `Task.dependsOn`, `Task.order` ASC within each level);
      `validateTaskGraph` runs at BOTH parse time and implement-launch time, so a cyclic or dangling
      graph fails fast with the rendered issue. When `settings.concurrency.maxParallelTasks === 1`
      (default), levels flatten into one serial queue — byte-for-byte the prior behaviour. When
      `maxParallelTasks > 1` (1–5), `runWaves` runs each wave's tasks concurrently up to that cap;
      waves stay strictly sequential. Each task runs in its own isolated git worktree
      (`<sprintDir>/worktrees/wt-<taskId>`); commits are folded onto one sprint branch (one PR). A fold
      conflict transitions the second task to `blocked`; relaunching re-forks from the advanced tip. On
      a resumed run, `scheduleIntoWaves` takes the settled tasks outside the resumable subset as
      `satisfiedDependencyIds`, so a dependent whose prerequisite already settled `done` (or `blocked`)
      doesn't misreport as a dangling edge; a genuinely unschedulable graph (cycle / self-edge / a
      truly unknown dependency) is a reported launch failure, never a silently empty (zero-wave)
      parallel plan. A run in which a task's branch errored finishes its other work, then ends failed naming the task.
- [x] **Blocked-task recovery is never silent** — settling a task `blocked` publishes a
      `TaskBlockedEvent` that raises the operator banner / OS notification; a generator self-block's
      own structured triage (`blockerClass` / `question` / `whatUnblocksMe`, from an optional
      extension to the `task-blocked` signal) is persisted onto the task and surfaced in the TUI and
      `ralphctl task list`. The rejected diff is captured — a deterministic `git stash` keyed on
      sprint + task, on both the serial (in-chain) and parallel (`wave-branch.ts` worktree-teardown)
      implement paths — and restored on the task's next attempt from the exact stash entry the task points at (a restore
      that conflicts resets the tree and leaves the diff in the stash); a worktree's branch ref is kept rather than
      deleted whenever its task ends blocked or the branch never completed its fold (unless its commits are in that
      stash entry), and survives until that task's next launch force-deletes it. `ralphctl task unblock <id>` (or the
      TUI's `u` / `B` chords) archives the prior attempts, per-criterion verdicts, and escalation stamps onto
      `Task.retiredAttempts` (folded back into `foldOutcomeStats`) instead of discarding them, resets the attempt
      budget, cascades to every upstream-blocked dependent, and reopens the sprint when needed (skipped, with a note
      naming the peer, when another sprint of the project already holds it). Blocked work is counted on
      every orientation surface (Home card, Sprints list, sprint picker, sprint-detail, settled-run
      summary, next-steps) and cannot be windowed off-screen in the Tasks panel. On the parallel path, a
      block or an opened attempt a task already persisted to disk survives even when its own branch then
      errors or aborts (`adopt-persisted-blocks` re-reads it ahead of the run's task-list write, and the fan-in itself only
      ever updates the one task each branch settled, never a sibling's), and whatever a cut-short branch left, committed
      on its ref or not, is stashed under the same key (the worktree is kept when that, or recording the pointer,
      fails). See `WORKFLOWS.md` for the end-to-end walk-through.
- [x] **Per-task generator-evaluator loop** — the attempt body is
      `start-attempt → pre-task-verify → restore-blocked-diff (guarded) → gen-eval inner loop (generator/evaluator per turn) → finalize → post-task-verify → commit (guarded) → quarantine-retry-diff (guarded) → settle-attempt → append-learnings → progress-journal`,
      wrapped in an outer `loop` over attempts. The restore is guarded on no terminal exit being set yet, so
      a pre-task-verify block never pops a diff nothing would quarantine again, and the verify baseline
      never includes earlier uncommitted work. Exits when the evaluator passes, `maxAttempts` is hit (transition to
      `blocked`), or a red post-verify with attribution `regressed` exhausts the attempt budget (also `blocked`; within
      budget it retries with the failing evidence in the generator prompt via `RETRY_FEEDBACK_SECTION`, unless the turn
      already blocked itself). A commit hook refusal retries the same way; a crashed generator's work is never
      committed. A single launch runs the outer attempt loop up to `maxAttempts` times per task (`maxAttempts === 1`
      preserves the prior single-attempt-per-launch behaviour).
- [x] **Per-flow model selection** — `settings.ai.implement` is a nested `{ generator, evaluator }` pair; each
      role carries its own `{ provider, model, effort? }` row, so the produce and score sessions can run on
      different providers / models / effort levels.
- [x] **`setupScript` runs once per affected repo per sprint** — outcome recorded as a structured `SetupRun`
      on `SprintExecution.setupRanAt`, including the post-setup working-tree check's durable answer
      (`SetupRun.tree`, once the check is wired) — outcome plus the paths the operator has seen (past 200,
      collapsed into covering directory entries rather than cut). On resume, a repo is skipped only when
      its LATEST row for that repo — ignoring no-script `skipped` rows — is ITSELF a `success` of the
      current command and also carries a complete answer (a later failed/spawn-error row, command drift,
      or a row missing or truncating the answer forces a re-run); any failure hard-aborts the chain with
      the failing repo named.
- [x] **Parallel worktree setup matches the main checkout's answer** — each task's isolated worktree re-runs
      the repo's `setupScript` and checks its own working-tree change against the main checkout's recorded
      `SetupRun.tree` (never by re-reading the main checkout, which sibling folds keep changing mid-wave): a
      path the main checkout already saw is discarded before the task's commit; an unseen path blocks only
      that task (kept with a warning under dirty-tree policy `continue`); no recorded answer for the repo
      blocks the task outright.
- [x] **`verifyScript` / `verifyGates` gates per-task settlement with pre/post attribution** — runs before the
      AI (pre-task) and before the commit (post-task), compared gate by gate. Attribution: `clean` / `regressed` /
      `baseline-broken` / `fixed-baseline`. A `baseline-broken` result does not block the AI; a `regressed` result
      triggers a retry within the attempt budget unless the turn already blocked itself (failing verify evidence
      injected via `RETRY_FEEDBACK_SECTION`); budget exhaustion transitions task to `blocked`. When
      `Repository.verifyGates` is present and non-empty, post-task verify runs only diff-scoped gates (pre-task
      always runs all gates). `Repository.verifyTimeout` is forwarded as `timeoutMs` to both calls; absent → 5-min
      runner default.
- [x] **Branch management** — `resolveBranchLeaf` asks on first run (new `ralphctl/<sprint-slug>-<short id>` branch
      preselected, stay on the current one, or a typed name); persists on `SprintExecution.branch`; per-task preflight
      verifies the right branch is checked out. A stayed sprint's PR opens from the checked-out branch.
- [x] **Resume of aborted runs** — tasks left in `in_progress` from a prior crash stay `in_progress` and
      are queued FIRST on relaunch; `start-attempt` settles the leftover `running` attempt as `aborted`
      (cause `harness-interrupted`, free against `maxAttempts`; kept in `attempts[]`) then opens a fresh attempt,
      resuming the generator's provider session when provider, model and cwd match. A resume that would
      exhaust the budget blocks the task before its body runs (`resume-budget-gate`), and the run continues
      with the next task. Manual `task unblock` is
      the only reset-to-`todo` path. The resume-from-aborted header surfaces in the TUI as
      "attempt N · resumed from aborted M at HH:MM (cause)" using the `AbortCause` discriminated union.
- [x] **Rate-limit retry** — adapter-side escalating backoff on `RateLimitError`; capped by
      `settings.harness.rateLimitRetries`.
- [x] **Idle-stdout watchdog** — wedged headless AI children get killed after a configurable idle threshold.
- [x] **EventBus emissions** — chain runner emits `ChainStarted` → per-step `ChainStepStarted/Completed/Failed`
      → `ChainCompleted/Failed/Aborted`; per-task `TaskAttemptStarted` / `TaskAttemptEvaluated` /
      `TaskRoundStarted` (carrying `roundN`, `attemptN`, `totalCap`).
- [x] **Plateau predicate** — consecutive evaluator rounds flagging the same failed-dimension set exit the
      loop with a plateau warning after `settings.harness.plateauThreshold` (2–5, default 3) rounds.
      A critique-Jaccard shift or a genuine work-product (changed-files-hash) change exempts a round; a
      commit-subject-only reword of an unchanged work-product no longer softens the plateau.
      This count-based predicate is the only plateau detector; the former in-loop `loop-diversity-check` and
      `entropy-check` guards were removed as strictly subordinate to it.
- [x] **Token-usage event** — `TokenUsageEvent` emitted once per spawn (`provider` is `AiProvider`,
      including `xai-grok`; model, context window, input/output, cache tokens). TUI `TokenBudgetCard`
      subscribes.
- [x] **Per-round artifacts** — generator and evaluator prompts written to
      `rounds/<N>/{generator,evaluator}/prompt.md` before each spawn; `outcome.md` written to
      `rounds/<N>/outcome.md` after settlement.
- [x] **Decision capture** — AI-emitted `<decision>` tags accumulate per-attempt on the implement ctx and
      render as the `### Decisions` subsection of each `progress.md` journal entry (the standalone
      `decisions.log` sink was retired).
- [x] **Episodic task memory** — earlier settled siblings (done / blocked) within the same sprint populate
      `{{PRIOR_EPISODES}}` in the generator prompt via `composeTaskEpisodes` (derives in-memory from
      `tasks.json`, no new persistence) and `summariseEpisodes` (compact markdown bullet list, up to 5 most
      recent). In-sprint only in this release; cross-sprint persistence is future work.
- [x] **Notifications** — terminal bell + macOS `osascript` fire on attention events when
      `settings.ui.notifications.enabled` is `true` (default).

## Review flow (apply-feedback)

- [x] **Distinct chain** — `review` flow lives in `application/flows/review/`; not embedded inside `implement`.
- [x] **Free-form feedback** — multi-line editor prompt; empty submission terminates the loop.
- [x] **AI session resumes via session id** — the harness reads back the per-task `session-id.txt` file from
      `<sprintDir>/implement/<unit>/rounds/<N>/generator/session-id.txt` and resumes the relevant task's session.
- [x] **EventBus emits `FeedbackRoundApplied`** per applied review round — `review-round.ts` publishes
      `{ type: 'feedback-round-applied', sprintId, round, at }` for each round the use case marks `applied`
      (timestamp from the injected clock); asserted on the in-memory bus in `tests/e2e/flows/review.test.ts`.
- [x] **Auto-done confirms blocked tasks** — the empty/repeat-feedback auto-done path loads the
      sprint's tasks and, if any are `blocked`, confirms before the `review → done` transition,
      naming them (`confirmBlockedTasksLeaf` — the same gate `close-sprint` composes). Confirm-and-
      proceed, never a refusal; a decline raises an `AbortError` and the sprint stays `review`.

## AI provider integration

- [x] **Five providers** — `claude-code`, `github-copilot`, `openai-codex`, `opencode`, `xai-grok`, each with
      its own adapter under `integration/ai/providers/<tool>/`. Sibling-isolated; cross-tool sharing through
      `providers/_engine/`. OpenCode is the aggregator: model ids are `<provider>/<model>`, its catalog is
      discovered at runtime via `opencode models` rather than a static list, and it is the only backend with
      a zero-auth free tier. Grok is the Grok Build CLI (`grok`); catalog `grok-4.7` / `grok-4.7-build-fast` /
      `grok-4.6` / `grok-4.5`; effort
      forwarded as `--effort` on both surfaces.
- [x] **File-based contract** — providers write `signals.json` and `session-id.txt` files per spawn (both under
      `rounds/<N>/<role>/`); the harness reads them post-spawn. No stdout parsing for signals or session IDs.
- [x] **Idle-stdout watchdog** — wedged children get reaped.
- [x] **Escalating backoff** — rate-limit retries use a fixed escalating wait schedule (1min → 5min → 30min →
      2h, last entry repeating) in `rate-limit-backoff.ts` (`integration/ai/providers/_engine/`).
- [x] **Interactive variant** — `InteractiveAiProvider` hands over the terminal (alt-screen swap to the AI's
      own UI); the TUI restores its alt-screen state on the way back.
- [x] **Bundled skills** — `installSkillsLeaf` / `uninstallSkillsLeaf` bracket every AI session that benefits
      from defaults. Skills are copied into `<repo>/<parentDir>/skills/ralphctl-<name>/` and git-excluded via a
      single `ralphctl-*` wildcard appended to `.git/info/exclude`. Project skills always win over bundled ones.
      Twenty bundled skills ship (`ralphctl-debugging-and-error-recovery`, `ralphctl-code-review-and-quality`,
      `ralphctl-test-driven-development`, `ralphctl-ponytail`, `ralphctl-karpathy-guidelines`,
      `ralphctl-idea-refinement`, `ralphctl-domain-driven-design`, `ralphctl-security-and-hardening`,
      `ralphctl-spec-driven-development`, `ralphctl-api-and-interface-design`, `ralphctl-performance-optimization`,
      `ralphctl-frontend-ui-engineering`, `ralphctl-deprecation-and-migration`, `ralphctl-code-simplification`,
      `ralphctl-source-driven-development`, `ralphctl-observability-and-instrumentation`,
      `ralphctl-codebase-design`, `ralphctl-writing-for-agents`, `ralphctl-humanizer`, `ralphctl-ambition` — per-skill default/recommended phases in `_engine/registry.ts`'s
      `BUNDLED_SKILLS`). Each is validated by `skill-contract-checker.ts` (hard-fail on contract violation)
      before it can ship; a skill may be a folder (`SKILL.md` plus `references/`, `scripts/`, `assets/`). Operator drop-in skills (`~/.ralphctl/skills/{claude,copilot,codex,opencode,grok}/…`) install
      through the same path; violations are warnings only.
- [x] **Opt-in phase-folder skills (#216)** — a provider-agnostic, per-flow opt-in source under
      `<appRoot>/skills/<flow>/<name>/SKILL.md` (`createPhaseSkillSource`), composed with the bundled /
      project / operator sources and resolved by one seam (`createResolvedSkillSource`): a phase-folder
      copy shadows a same-named bundled default (dedupe, last wins), then the per-flow disabled set —
      the durable `settings.ai.skills[flow].disabled` preference, or the customize picker's per-run
      override, which replaces rather than unions with the saved preference — is subtracted. The Skills
      catalog view (`SkillCatalogPort` / `createSkillCatalog`) drives enable (copy + `.provenance.json`
      stamp) / disable (remove) / update / update-all, and classifies each install `manual` / `in-sync` /
      `update-available` / `locally-modified` from that stamp. See `ARCHITECTURE.md` § Skills subsystem
      and `AI-SETTINGS.md` § skill opt-out for the full contract.
- [x] **Provider-native context file** — the `readiness` flow fans out across every uniquely referenced
      provider in `settings.ai`, writing one native context file per distinct provider: `CLAUDE.md`
      (claude-code), `.github/copilot-instructions.md` (github-copilot), `AGENTS.md` (openai-codex,
      opencode, and xai-grok alike — the three follow the cross-tool `AGENTS.md` convention, but each
      runs its own probe/propose/write leaf, so a mixed Codex + OpenCode + Grok config writes
      `AGENTS.md` in sequence, each later write backing up the previous). A single-provider config
      produces exactly one file. Readiness `AssistantTool` for Grok is `'grok'`.
- [x] **Portable, provider-native agent definitions** — a bundled + operator-authored `AgentDefinition`
      catalog (Markdown + YAML frontmatter: `name`, `description`, optional `model`/`effort`) renders to
      each provider's native sub-agent format at launch — `.claude/agents/*.md` (Claude),
      `.github/agents/*.agent.md` (Copilot, `COPILOT_AGENT_MAX_BODY_CHARS` 30000-char body cap enforced by
      the renderer), `.codex/agents/*.toml` (Codex), `.opencode/agents/*.md` (OpenCode),
      `.grok/agents/*.md` (Grok) — via `createFilesystemAgentDefinitionAdapter`, shared
      across the five per-provider adapters (`integration/ai/agents/{claude,copilot,codex,opencode,grok}/`). Bundled
      definitions (`ralphctl-generator`, `ralphctl-evaluator`) ship in `_engine/registry.ts`'s
      `BUNDLED_AGENT_DEFINITIONS`; operator drop-ins under `<appRoot>/agents/*.md` win a name collision
      (`composeAgentDefinitionSources`); a project-authored file already at the destination path always
      wins over both (install skips it, leaving it untouched). `checkAgentDefinitionQuality` flags vague
      operator definitions (short body, no structure, or an evaluator-role definition never mentioning
      verification vocabulary) as warnings only — never blocks install.

## Per-flow model selection

- [x] **Settings shape** — `settings.ai` is a flat record: an optional global `ai.effort` plus per-flow rows
      `ai.{refine,plan,readiness,ideate,createPr}` (each `{ provider, model, effort? }`) and a nested
      `ai.implement.{generator,evaluator}` pair. `detect-scripts`/`detect-skills` reuse the `readiness` row and
      `review` reuses the `implement` row — there is no `settings.ai.models` sub-object. Each flow reads its own
      provider/model/effort.
- [x] **Provider × model validation** — a row's `model` must be either in the configured provider's catalog
      (`src/domain/value/settings-models/<provider>.ts`) or any non-empty trimmed custom string; the per-flow
      `effort` validates against the provider's native vocabulary. Custom (off-catalog) model ids parse at load
      time and are rejected by the provider CLI at spawn time, not by the persistence schema.
- [x] **Agent-definition role binding** — `settings.ai.implement.agents.{generator,evaluator}` optionally
      binds one implement role to a catalog agent-definition's `name`; either, both, or neither role may be
      bound, and `ralphctl settings set ai.implement.agents.<role> <name>` with an empty value clears it. A
      resolved binding's `model`/`effort` win over the role's own per-flow row, which otherwise wins over
      the global `ai.effort` default (`resolveAgentOverride`: definition > per-flow row > global). An
      unknown or unresolvable bound name is a logged warning, not a launch failure — the role then runs
      unaided, exactly as if unbound.

## Doctor

- [x] **`ralphctl doctor`** runs every check; per-check rows with status (`pass` / `warn` / `fail`); an aggregate
      result card at the bottom in the TUI, a Ready / Not ready line from the CLI. No AI CLI on `PATH` is a
      failure.
- [x] **TUI doctor hotkey** (`!`) opens the same view from anywhere.

## Settings

- [x] **Hand-authored settings panel** — TUI rows are built from an explicit section/field model in
      `settings-view-model.ts` (`buildSections` / `buildFlowFields`), not by introspecting `SettingsSchema`:
      each field declares its prompt `kind` (`select` / `text` / `preset` / `map-add` / `map-entry`) that the
      Zod type cannot express. Edits save immediately via the `settings-set` flow → `SettingsRepository.save()`.
- [x] **CLI parity** — `ralphctl settings show` prints the current settings; `ralphctl settings set <key> <value>`
      sets a single key (plus `settings apply-preset`).
- [x] **Schema validation on read** — corrupt or v0.6.x-shaped `settings.json` files surface a typed
      `ParseError` (subCode `schema-mismatch`) from the persistence boundary, now carrying a repair `hint`
      (`json-settings-repository.ts`) that the CLI renders (`bootstrap.ts` appends the hint to the
      settings-load error before `report-cli-error.ts` prints it).
- [x] **`schemaVersion`** — written on every save; migration path runs before validation if the on-disk shape
      changes in a future version.

## CLI surface

- [x] **Surface is deliberately smaller than the pre-TUI CLI** — interactive flows (refine / plan / ideate /
      implement / readiness / create-sprint) stay TUI-only. The CLI exposes only inspection commands +
      one-shot operations: `doctor`, `demo`, `completion <shell>`, `export-context`, `export-requirements`,
      `create-pr`, `agents {list}`, `skills {list}`, `settings {show,set,apply-preset}`,
      `project {list,show,remove}`, `sprint {list,show,set-current,activate,close,reopen,remove,progress}`,
      `ticket {list,show,add,remove}`, `task {list,show,unblock}`, `runs {list,prune}`. `demo` is the one
      exception that DOES mount the TUI by default (`--no-launch` to skip it) — it seeds a throwaway
      sandbox rather than operating on the user's own data root. `sprint reopen <id>` is the CLI-only
      door back from `done` to `review`; the TUI has no direct equivalent — it reaches the same
      transition only as a side effect of unblocking a task on a closed sprint.
- [x] **Each one-shot command** has a `tests/e2e/cli/<name>.test.ts` pinning the success-path stdout —
      including `create-pr` and `export-requirements` (help shape + validation/error stdout), closing
      the set. `sprint reopen`'s idempotent-vs-real-transition output and `sprint close`'s blocked-task
      confirm are pinned by sibling files under `tests/unit/application/ui/cli/commands/` that drive
      the same CLI harness (`runCliCaptured`) rather than living at that canonical `tests/e2e/cli/` path
      — the coverage exists, just not filed at the convention this bullet otherwise describes.
- [x] **Exit codes** — `0` success, `1` error. Set via `process.exitCode = 1` (`cli.ts`) / `process.exit(1)`
      (`bootstrap.ts`, `launch.ts`); `0` by default. An `AbortError` reaching the top-level catch in
      `cli.ts` exits `130` (`EXIT_INTERRUPTED` in `report-cli-error.ts`).

## TUI

See [DESIGN-SYSTEM.md](./DESIGN-SYSTEM.md) for tokens, components, view patterns, and copy rules.

- [x] **Alt-screen takeover** — bare `ralphctl` enters the alt-screen buffer + hides cursor via
      `createInkHost({ alternateScreen: true })`; restored on unmount and signal-safely on
      `exit` / `SIGINT` / `SIGTERM` / `SIGHUP` / `uncaughtException` through Ink's bundled `signal-exit`.
- [x] **Non-TTY fallback** — a non-TTY stdin/stdout (pipe / CI / cron) bails at the top of `launchTui`
      (`launch.ts`) with a one-line stderr hint + exit 1 before the Ink mount, rather than dumping Ink's
      raw-mode stack trace. (The guard checks `process.stdin.isTTY` / `process.stdout.isTTY` directly; `CI` /
      `RALPHCTL_NO_TUI` only gate implicit interactive prompting inside the `implement` flow.)
- [x] **Persistent banner** — `<Banner />` renders on every view via `<ViewShell />`. Quote stabilises at
      module load.
- [x] **Help overlay** — `?` opens `<HelpOverlay />`; rendered from the centralised keyboard map.
- [x] **Centralised keyboard map** — one table; adding a binding is one edit.
- [x] **Multi-flow nav** — Tab / Shift+Tab cycle running flow sessions; `Ctrl+1..9` direct-jump;
      `SessionsView` lists every runner with status + age. Both chords are gated off while a prompt
      or overlay is mounted.
- [x] **Live execute view** — `ExecuteView` subscribes to the EventBus; renders the header step strip,
      `FlowStepsTree`, `TasksPanel` (per-task `TaskStepTree`) and `RecentEventsTail`. Late attach is lossless (synthetic replay).
- [x] **Form retry loop** — create-project / add-ticket / add-repository views retry on validation
      errors instead of popping back to home: an `error` step with esc-to-go-back, or in add-ticket a return to the
      review with everything kept.
- [x] **Windowed-list primitive** — all long, scrollable, homogeneous lists mount through
      `windowed-list.tsx` (`computeListWindow` / `useListWindow` / `WindowedList` / `OverflowRow`). Id-based
      cursor survives reorder/eviction. `↑/↓` primary, `j`/`k` alias, `PgUp`/`PgDn` page, `Home`/`End` jump.
      `▴/▾` overflow cues. A view that owns its list cursor passes `suppressScrollArrows` to its `ViewShell`
      (translated to `ScrollRegion`'s internal `suppressArrows`) so `↑/↓` / `PgUp`/`PgDn` aren't double-handled.
- [x] **Responsive Execute view** — sidebar layout at `lg`+ (≥140), compact (no
      rail column) at `md` (100–139), single-column below `md`. The step tree and strip render `Element.label` when present; long labels
      are clipped with `…` to the column budget.
- [x] **TUI hotkeys** — `b` banner compact ↔ full toggle; `g` progress overlay (reads `progress.md` on
      demand); `y` yank active-task summary to clipboard; `P` cross-project project picker; `S`
      cross-project sprint picker (with `t` toggle-scope and `f` hide-done inside the picker); `j`/`k`
      task-card navigation; `e` expand done-criteria for the focused card (falls back to the active
      task while nothing is focused yet); `c` cancel-scope picker (attempt vs whole flow).
- [x] **Baseline-health card + chip** — `BaselineHealthCard` and `BaselineHealthChip` surface
      `SprintExecution.setupRanAt` history in the context column.
- [x] **Token-budget card** — `TokenBudgetCard` subscribes to `TokenUsageEvent`; renders
      `(input + output) / contextWindow` when both are known.
- [x] **Status banner** — tiered `info` / `warn` / `error` `StatusBanner` replaces the old
      single-purpose `RateLimitBanner`. Driven by `BannerShowEvent` / `BannerClearEvent`.
- [x] **Evaluation-artifact surface** — `EvaluationOverlay` (`v`, from the Execute tasks panel or a
      sprint-detail task row) and `ralphctl task evaluation <taskId>` read the attempt's own
      `evaluation.md`; `EvaluatorFailurePanel` renders the parsed per-dimension verdict inside it. A
      stale / absent artifact path or a pruned workspace degrades to the one-line verdict.
- [x] **NO_COLOR accessibility** — `glyphFor(signalKind)` adds shape-redundant glyphs so signal kinds
      remain visually distinguishable when `NO_COLOR=1` suppresses colour encoding.
- [x] **Idle-state ticker** — tasks panel shows last-note signals when no task is `in_progress`.
- [x] **ETA estimate** — attempt header shows a median-round-duration ETA derived from past settled
      attempts for the same task.
- [x] **Blocked-task visibility** — a `blocked` task is counted on every orientation surface: the Home
      active-sprint card and the settled-run summary count blocked tasks beside the rest, the Sprints list and
      cross-project sprint picker carry a `N blocked` badge per sprint (`loadTaskHealthBySprintId`), and
      sprint-detail's header / `NextStepCard` name the blocked tasks in a warning presentation even once the sprint
      is `done`. On a settled run the Tasks panel collapses to one row per task, with the cursor on the task the
      run stopped in, else the first `blocked` one. `u` unblocks the focused card (Tasks panel, sprint-detail) or
      bulk-unblocks every stuck task in the focused sprint (Sprints list); sprint-detail's `B` jumps the cursor to
      the next blocked task, wrapping.
- [x] **Skills catalog view (#216)** — `SkillsView` (Home menu, hotkey `K`) lists every bundled skill
      with its per-flow install status; `e`/`d`/`u`/`U`/`r` enable / disable / update / update-all /
      reload. A destructive `update` on a `locally-modified` install confirms first via `ConfirmCard`;
      `updateAll` never touches `locally-modified` or `manual` installs. The pre-launch customize
      picker's skills step (checklist, run-only vs remember) is the per-run counterpart — see
      `WORKFLOWS.md` for the navigation walk-through.

## Build & Distribution

- [x] **Two-stage build** — `tsup` compiles `dist/cli.mjs`; `tsx scripts/build-assets.ts` copies prompts +
      bundled skills into `dist/{prompts,skills}/` and writes `dist/manifest.json`.
- [x] **Dual-mode loading** — `FsTemplateLoader` and `bundledSkillSource` detect bundled mode by probing the
      filesystem for a co-located `prompts/` / `skills/` dir beside the running module, never by artifact
      filename — tsup code-splitting rewrites `import.meta.url` to a hashed `cli-<hash>.mjs` chunk, and an
      earlier filename check (`import.meta.url.endsWith('/cli.mjs')`) missed that chunk, shipping a bundle
      that silently served empty prompts in 0.15.0. Fixed in 0.15.1 (`resolveTemplatesDir` / `resolveBundledRoot`).
- [x] **Startup bundle-integrity probe** — `integration/system/bundle-integrity.ts` runs once per process
      (wired into `bootstrap/bootstrap-app.ts`, shared by the CLI and TUI, right after `wire()`, via
      `run-bundle-integrity-check.ts`). Bundle-mode-only, detected the same filesystem-probe way as the item
      above (a `manifest.json` sitting beside the running module; absent in `tsx` dev, so dev silently skips):
      existence-checks every asset `scripts/build-assets.ts` recorded and cross-checks the manifest's
      `packageVersion` against `cli-metadata.ts`'s running version. A missing asset or version mismatch
      surfaces a one-line `StorageError` naming the count/mismatch plus a "reinstall ralphctl" hint; a
      malformed/unparseable manifest degrades to a warning log, never a hard crash.
- [x] **CI tarball smoke** — `pnpm pack` + `npm install` into a tmp dir + `ralphctl --version` from arbitrary
      cwd exits 0 and prints the version from `package.json`.
- [x] **`--provenance`** flag on npm publish.

## Data migration & versioning

- [x] **Auto-migration on startup** — a `data/.ralphctl-data-version.json` stamp (`DATA_VERSION` in
      `integration/persistence/data-migration/version-marker.ts`) tracks migration state; pending migrations
      run automatically before first use (`data-migration/apply.ts`, with a `dry-run.ts` preview).
- [x] **One-time consent splash + backup** — the TUI migration gate (`ui/tui/migration/migration-gate.tsx`)
      shows a one-time consent splash and backs up `data/` before renaming existing entries to the slug
      layout. The backup copies symlinks as links and skips sprint `worktrees/` (repo checkouts the
      migration never writes into). `config/` is never touched.
- [x] **Slug-rename with legacy tolerance** — on-disk entries use `<id>--<slug>` (`NAME_SEPARATOR` in
      `integration/persistence/storage.ts`); resolvers still read the legacy bare `<id>` form so un-migrated
      data loads.
- [x] **Best-effort settings migration on read** — `_engine/run-migrations.ts` upgrades on-disk settings
      records in place (unknown fields preserved); the canonical shape is rewritten on the next `save()`.
- [x] **Legacy v0.6.x guard** — `bootstrap/legacy-layout-detector.ts` detects a pre-0.7 `~/.ralphctl/`
      layout at boot, refuses to start, and prints the exact backup command. Bypass with
      `RALPHCTL_SKIP_LEGACY_CHECK`; no data is touched.

## Things deliberately deferred

- **File-overlap-aware wave partitioning** — today, two same-wave tasks that touch the same file resolve
  at fold time (first folds, second's cherry-pick conflicts → `blocked`; relaunch re-forks from the
  advanced tip and usually succeeds). Pre-partitioning waves by file overlap to eliminate the conflict
  case is deferred.
- **Cross-provider escalation** — escalation today stays within a provider (e.g. Sonnet → Opus); switching
  providers mid-task carries auth/context/tool hazards and is deferred.
- **Real-provider e2e tests** — every Claude / Copilot / Codex / OpenCode / Grok provider test uses a fake `spawn`;
  `MANUAL-TEST-PLAYBOOK.md` Scenario 15 is the one place OpenCode runs against the real CLI, and Scenario 20
  is the Grok live-CLI counterpart; both are manual, not automated.
- **Onboarding-status doctor probe** — no per-(project, repo) "onboarding state" is modeled in the domain
  (`Project` / `Repository` carry no onboarding field), so doctor reports none. Per-(project, repo) health is
  instead covered by the `integrity` probes (repo-path resolution, default-branch resolution, sprint/execution
  pairing). A dedicated onboarding probe is deferred until the concept exists.
- **Prompt transcript (dim resolved-prompt history)** — `prompt-host.tsx` renders only the head prompt; the
  queue (`prompt-queue.ts`) is a strict serial mutex that shifts resolved prompts off and discards them. A
  transcript keeping resolved prompts visible (dim, clearing after an idle window) was specced but never built
  and runs counter to the modal-queue design; deferred.

## Procedural memory

- [x] **Learning ledger** — per-attempt `<learning>` signals appended (best-effort) to
      `<dataRoot>/memory/<projectId>/learnings.ndjson`; records carry `id`, `text`, `repo`, `repoName`,
      `taskKind`, `sprintId`, `taskId`, `timestamp`, and `promotedAt` (null until distilled).
- [x] **Distill step (opt-in)** — at sprint close (both `close-sprint` and `review` auto-done paths) a
      human-gated step (default: No) promotes curated learnings into each provider's native context file
      via the per-distinct-provider fan-out (one file per provider, no symlinks). Runs while the sprint is
      still `review` so an abort leaves it re-runnable.
- [x] **Skill suggestions acted on** — the `readiness` flow offers to install/scaffold each
      `SkillSuggestionsSignal` entry; human gate mandatory (no auto-install); accepted suggestions
      persisted on `Repository.suggestedSkills`.
