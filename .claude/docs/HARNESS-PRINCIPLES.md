# Harness Principles

Distilled from the two Anthropic harness articles and the martinfowler.com structured-prompt series. Each
principle below carries a **ralphctl status** (`applied` / `partial` / `gap`) and a **code anchor** — the
exact path where the principle is exercised today. `partial` and `gap` rows each name a concrete next step.

## Sources

The inline **Source.** labels throughout this doc map to these canonical references — open the original when
a principle's rationale needs its full framing:

- **Anthropic — Harness Design** → [Harness Design for Long-Running Application Development](https://www.anthropic.com/engineering/harness-design-long-running-apps)
- **Anthropic — Effective Harnesses** → [Effective Harnesses for Long-Running Agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- **Zhang & Xia (martinfowler.com) — Structured Prompt Driven** → [Structured-Prompt-Driven Development (SPDD)](https://martinfowler.com/articles/structured-prompt-driven/) — companion piece by Birgitta Böckeler: [Harness Engineering for Coding Agent Users](https://martinfowler.com/articles/harness-engineering.html)

**When to read this doc:**

1. Before any structural change to `src/application/chain/`, `src/application/flows/<flow>/`,
   `src/application/registry.ts`, or `src/integration/ai/providers/_engine/`.
2. Before adding a new chain primitive, a new flow, or a new sub-agent.
3. On every new model release (Opus bump, Sonnet bump) — walk the `partial` and `gap` rows and ask whether
   any `applied` row has become over-built relative to the new capability baseline.

---

### 1. Multi-agent split (planner / generator / evaluator)

**Rule.** Separate the agent that writes the spec from the agent that generates code from the agent that
grades it. Mixing roles degrades all three.

**Source.** Anthropic — Harness Design: _"Multi-agent GAN structure — planner / generator / evaluator.
Evaluators tuned to skepticism; tuning standalone evaluator > making generator self-critical."_

**ralphctl status.** `applied`

**Where it lives.**

- Planner: `src/application/flows/plan/` (AI expands ticket list into `tasks.json`)
- Generator: `src/application/flows/implement/leaves/generator.ts`
- Evaluator: `src/application/flows/implement/leaves/evaluator.ts`
- Reproduction (2026-08, defect-shaped tasks only): `src/application/flows/implement/leaves/reproduce.ts` —
  a fourth, narrower role that sits BEFORE the generator's first turn, once per task, guarded to
  `bugfix`-classified tasks. It writes and runs one failing test demonstrating the reported defect; the
  harness re-runs the claimed command itself and only accepts the artifact when that re-run fails on its own —
  a pass, or a run killed on timeout or the output cap, proves nothing.
  Not a peer of the generator/evaluator split — it hands both of them a shared, harness-verified starting
  fixture (ORACLE-SWE, arXiv 2604.07789).

---

### 2. File-based agent communication

**Rule.** Agents write files; other agents read and respond. No stdout parsing for structured output — that
breaks whenever a CLI vendor changes their JSON shape.

**Source.** Anthropic — Harness Design: _"File-based agent communication. Agents write files; other agents
read and respond. Keeps work faithful to spec without over-specification."_

**ralphctl status.** `applied`

**Where it lives.**

- `signals.json` contract: the AI writes `signals.json` via its Write tool into `session.signalsFile`; the
  per-provider headless adapters (`src/integration/ai/providers/{claude,codex,copilot,opencode,grok}/headless.ts`)
  thread that path and consume it post-spawn; per-task path computed in
  `src/application/flows/implement/leaves/round-artifacts.ts` (`roundSignalsPath`); schema/validation under
  `src/integration/ai/contract/_engine/`
- Session-id file: `src/integration/ai/providers/_engine/persist-session-id.ts`
- Per-spawn layout: `<sprintDir>/<flow>/<unit>/rounds/<N>/{generator,evaluator}/signals.json`
- **Structured `task-blocked` triage (2026-09).** `TaskBlockedSignal` (`src/domain/signal.ts`) gained three
  optional fields — `blockerClass` (`TaskBlockerClass`: `missing-information` / `ambiguous-request` /
  `contradictory-information`, taxonomy from HiL-Bench, arXiv 2604.09408), `question`, and `whatUnblocksMe` —
  so a generator self-block carries the same structure as a signal, not free-form `reason` prose alone. All
  three are optional so a legacy or minimal emission still validates. Persisted onto `BlockedTask`
  (`src/domain/entity/task.ts`) and surfaced in the TUI tasks panel (`task-header.tsx`) and
  `ralphctl task show` (`ui/cli/commands/task.ts`).
- **Contract-checker rule S7 (2026-09).** `skills/_engine/skill-contract-checker.ts` gained a seventh rule
  flagging a bundled skill that instructs emitting an angle-bracket signal tag (e.g. `<task-complete>`) —
  the shipped contract is a typed `signals.json` object, never an XML/HTML-style tag. The nine bundled
  skills that taught the tag form (a stale shorthand predating the typed contract) were rewritten to
  describe the real one; S7 is what stops that drift from being reintroduced.

---

### 3. Progress file as session handoff

**Rule.** Each new context window must be able to orient itself from a file — not from memory, not from
stdout history. The progress artefact is the handoff between "shifts."

**Source.** Anthropic — Effective Harnesses: _"Agents work like software engineers collaborating across
shifts — each new engineer arrives with no memory of what happened on the previous shift."_ Progress file
= the shift handoff note.

**ralphctl status.** `applied`

**Where it lives.**

- Append-only sprint journal: `src/application/flows/implement/leaves/progress-journal.ts`
- Status-transition separator: `src/application/flows/_shared/progress/append-journal-separator.ts` (records
  `activated` / `transitioned to review` / `closed` lines between task-attempt sections)
- Prompts that consume it: `progress.md` body inlined via `{{PRIOR_PROGRESS}}` (wrapped in `<prior_progress>`)
  in `src/integration/ai/prompts/plan/template.md`, `src/integration/ai/prompts/evaluate/template.md`,
  `src/integration/ai/prompts/implement/template.md` (~line 82), `src/integration/ai/prompts/ideate/template.md`
  (~line 47), and `src/integration/ai/prompts/refine/template.md` (~line 40)
- **Auto-derived continuation-state fields (2026-08).** Each attempt section now carries a deterministic
  `### Continuation state` block — attempt terminal status, pre/post verify-run outcomes, pre/post attribution
  verdict, the landed commit's subject (gated on a commit actually landing), and a "Resumed after" breadcrumb
  when the attempt opened as a resume of a prior harness-aborted attempt — composed from harness-held
  `Attempt`/`RecoveryContext` data, never model prose. Source: `src/business/sprint/render-journal-entry.ts`
  (`JournalContinuationState`); the whole block is additive and omitted when nothing resolves.

---

### 4. Git as state backbone, descriptive commits

**Rule.** Every task attempt ends in a commit. The AI agent reads `git log` at session start; commit
messages are its memory of what changed and why.

**Source.** Anthropic — Effective Harnesses: _"Git as state backbone. Descriptive commit messages enable
revert + recovery. Model reads git logs at session start."_

**ralphctl status.** `applied`

**Where it lives.**

- Commit leaf: `src/application/flows/implement/leaves/` (commit-message signal drives per-task commits)
- Conventional-commit shape: applied as a convention by the `/commit` skill (not enforced by a commitlint
  config or commit-msg hook)

---

### 5. Hard cap on attempts → blocked or done-with-warning

**Rule.** When the generator-evaluator loop exhausts its attempt budget, the task must not be silently
dropped. Silent failure hides bugs; surfacing the outcome is mandatory.

**Source.** Anthropic — Harness Design: _"Hard thresholds — any failed criterion triggers rework. Sprint
contracts define testable success up-front."_

**ralphctl status.** `applied` with deliberate deviation from the strict rule — see below.

**Where it lives.**

- `maxAttempts` setting: `src/application/chain/run/iteration-config.ts`
- Settle leaf: `src/application/flows/implement/leaves/settle-attempt.ts` (transitions to `blocked` or `done`)
- Task status enum includes `blocked` and `done`: `src/domain/entity/task.ts`
- A flaky verify outcome is never silent either: the journal's verify bullet carries a `flaky:` suffix and the
  attempt's `VerifyRun.flakyFailure` persists it (`render-journal-entry.ts`).
- **Outer attempt loop.** `per-task-subchain.ts` wraps the full per-attempt segment in a
  `loop('task-attempts-<id>', …, { maxIterations: task.maxAttempts, shouldStop })` so a single
  launch can run up to the effective `maxAttempts` rounds per task (`task.maxAttempts` stamped at
  plan time, with a `settings.harness.maxAttempts` fallback for legacy tasks). The graduated remedy
  ladder (row 6) fires within this outer loop — climbing one model rung per plateau or
  budget-exhausted exit, then a top-of-ladder same-model nudge, then (on by default,
  `settings.harness.bestOfNCandidates`; the five `*-economic` presets opt out)
  one best-of-N candidate-sampling attempt, while evaluator-malformed exits get a plain same-model
  retry — each retry consuming one attempt of the budget. `maxAttempts === 1` is byte-for-byte the
  prior one-attempt-per-launch behaviour.

**Deviation: true exhaustion → done-with-warning, not blocked.** When every remedy is exhausted (all
attempts spent, no rung remaining, or `escalateOnPlateau === false`), the task transitions to `done`
with an `AttemptWarning` rather than `blocked`. Rationale: the AI produced work on every attempt; a
`blocked` outcome would abandon it and require the operator to manually unblock. `done-with-warning`
preserves the work product and surfaces the outcome honestly (sprint journal verdict
`pass-with-warning`, the PR body's "Completed with warnings" section, the TUI tasks panel glyph) so
the operator can review and decide. The paths that DO transition to `blocked` are the own-failure
exits: a generator self-block (`<task-blocked>`), a pre-task-verify hard block, a red post-task
verify attributed to the AI's own work, and a parallel-path fold conflict.

**A blocked task's own rejected work must also survive (2026-09).** Quarantine used to be a
serial-path-only concern; it now runs on BOTH implement paths, because leaving a blocked task's
rejected diff in place is only safe where nothing else destroys it, and the parallel path's
worktree teardown does:

- Serial path: `quarantine-blocked-diff.ts`'s chain leaf, spliced after the attempt loop.
- Parallel path: `wave-branch.ts`'s `withWorktree` calls the leaf's now-exported core
  (`runQuarantineBlockedDiff`) directly — outside the chain — from its teardown sequence, BEFORE
  `git worktree remove --force` would otherwise destroy the same rejected diff. Both call sites
  stash under the identical deterministic message (`quarantineStashMessage`) and record the same
  durable `blockedReason` pointer.
- The parallel path additionally KEEPS the worktree branch ref whenever the task ended blocked OR
  the branch never completed its fold (abort/throw) (`cleanupWorktree` skips `git branch -D`) rather
  than deleting it — a fold-conflict block re-projects an already-`done` task whose commits landed
  ONLY on that ref, and an interrupted fold leaves an already-`done` task's commits equally ref-only,
  so deleting it would strand verified work in the reflog until GC. `setupWorktree`'s defensive
  `gitDeleteBranch` already tolerates a leftover ref on relaunch, so keeping it uniformly
  (own-failure blocks too) is cheap. Exception: once the stash entry the task points at holds the ref's commits, the ref
  is deleted. Keeping it is also bounded: that same defensive delete closes the recovery window at the task's next
  launch, after which the commit SHA in tasks.json/progress.md is the only handle left.
- Restoring a quarantined diff (`restore-blocked-diff.ts`) pops the exact entry the task points at, by commit id
  (`_shared/stash-entry.ts`), never a numeric stash index. On the parallel path this alone was
  not enough: several worktrees can push/list/pop against the ONE shared `refs/stash` ref
  concurrently, and a sibling's push between one call's list and its own pop shifts every later
  index — so `git-stash.ts` serialises every stash push/list/pop behind an in-process
  FIFO mutex (`withStashMutex`), making each call's list-then-act sequence atomic against the others.
  Worktree bookkeeping needs the same treatment: a half-done `worktree add`/`remove` briefly leaves
  `.git/worktrees/<x>` incomplete, and a sibling's `worktree add`/`list`/`prune` or `branch -D`/`-m`
  walking it dies with `failed to read …/commondir` — so those run behind a per-repo FIFO mutex
  (`withWorktreeMutex`, `git-worktree-mutex.ts`).
- `unblockTask` (`domain/entity/task-lifecycle.ts`) archives, rather than deletes, the attempts,
  criteria verdicts, and escalation stamps a clean restart clears off the live task — appended to
  `Task.retiredAttempts` (oldest first) so the forensic record of what happened before the operator
  intervened survives even though the live attempt budget resets. `foldOutcomeStats` folds a
  retired run's attempts into the outcome report the same as live ones.
- A settle into `blocked` publishes `TaskBlockedEvent` (`business/observability/events.ts`) exactly
  once per block, never once per cascade-blocked dependent — `notification-subscriber.ts` routes it
  to an `attention`-level OS notification / operator banner, so the outcome in the rule above is
  surfaced actively, not only passively via the Tasks panel or `progress.md`.
- Blocked work is also no longer a dead end at the SPRINT level: closing a sprint with tasks still
  blocked is confirm-and-proceed, never a refusal (`sprint close` / the review flow's auto-done both
  load tasks and name the blocked ones before proceeding) — and unblocking one of those tasks later
  reopens the sprint automatically (`done → review` via the domain's `reopenDoneSprint`,
  `sprint.ts`), or on demand via `ralphctl sprint reopen <id>`, so a closed sprint's blocked work
  stays reachable rather than permanently stranded.
- Every `BlockedTask` also carries a closed-set `blockCause` (WHAT happened — `upstream-dependency`
  / `generator-self-block` / `pre-verify-red` / `post-verify-regression` / `commit-rejected` / `fold-conflict` /
  `worktree-setup-failure` / `operator-cancelled` / `budget-exhausted` / `unknown`) and `faultSide`
  (WHO owns the repair — `model` / `harness` / `environment` / `grader` / `unknown`), inferred by
  `classifyBlock` when a call site doesn't supply it explicitly (`task-lifecycle.ts`). This is
  classification metadata only as of this writing — persisted and schema-validated
  (`integration/persistence/task/task.schema.ts`), but not yet read by `escalation-policy.ts` or any
  other decision path; a future remedy-skipping use is the motivating design, not a shipped behaviour.

---

### 6. Plateau detection (no productive iteration)

**Rule.** When consecutive evaluator rounds flag the same failed-dimension set without improvement, exit the
loop with a plateau warning rather than exhausting the full attempt budget on non-productive work.

**Source.** Anthropic — Harness Design: _"Early signs [of evaluator failure]: identifying issues then talking
self into approving anyway; superficial testing."_ Plateau detection is the harness-side guard against this.

**ralphctl status.** `applied`

**Where it lives.**

- `plateauThreshold` (2–5, default 3 — leaves one in-loop change-approach round; see PERFORMANCE.md): `src/application/chain/run/iteration-config.ts`
- Exemptions (score improvement, commit progress, critique-Jaccard shift prevent counting): same file
- Loop predicate in the implement flow: `src/application/flows/implement/`
- **One detector, calibrated.** The calibrated predicate (`business/task/plateau-detection.ts`)
  owns the window size (`plateauWindowSize`) and the exemption cascade. The two bolt-on leaves that used
  to run right after the evaluator — `loop-diversity-check` and the opt-in `entropy-check`
  (`settings.harness.entropyPlateauDetector`) — were strictly subordinate to it (gated on its window, so
  reached only where it had already exited) and were removed as non-load-bearing scaffolding, the § 14
  removal this row anticipated. `PlateauSource` keeps `diversity` / `entropy` only so old persisted
  attempts still parse.
- **Graduated remedy ladder** (`src/business/task/escalation-policy.ts` + `escalation-map.ts`): on a
  plateau the policy spends remedies cheapest-first — climb the model ladder **one rung per plateau**
  (`escalate`, re-stampable, bounded by `maxAttempts`), then a single top-of-ladder same-model `nudge`
  with a change-of-approach directive, then (on by default, once per task,
  `settings.harness.bestOfNCandidates`; the five `*-economic` presets opt out) a `best-of-n` rung that
  samples N candidates on the unchanged model and selects among them by
  verification then judging, then `topped-out` (keep the work). See PERFORMANCE.md "Escalation on plateau".
- **Evaluator lockstep (2026-08).** Every generator MODEL-rung climb (`escalate`) — not only the
  same-model effort rung (`escalate-effort`, #256) — now also carries the evaluator's own same-model
  effort bump when it has headroom (Verification Horizon, arXiv 2606.26300: a fixed verifier weakens as
  the generator strengthens). Computed by the shared `computeEvaluatorEffortCarry` helper in
  `escalation-policy.ts` against the evaluator's OWN provider/model/effort triple — the evaluator's
  MODEL itself is never escalated, effort only.

---

### 7. Idle watchdog (kill wedged children)

**Rule.** A headless AI process whose stdout has been silent past a configurable threshold must be killed.
A stuck child cannot be allowed to strand the harness indefinitely.

**Source.** Anthropic — Effective Harnesses (implicit): robust harnesses detect and recover from wedged
sessions rather than waiting for user intervention.

**ralphctl status.** `applied`

**Where it lives.**

- `src/integration/ai/providers/_engine/idle-watchdog.ts`

---

### 8. Rate-limit retry with session resume

**Rule.** On a 429, retry with exponential backoff and pass `--resume <session-id>` so the AI continues
from where it stopped — not from scratch. Restarting wastes the prior context window.

**Source.** Anthropic — Effective Harnesses: resume via git state and session continuity. Harness Design:
_"Context resets > compaction for models with context anxiety."_

**ralphctl status.** `applied`

**Where it lives.**

- Retry loop: `src/integration/ai/providers/_engine/rate-limit-backoff.ts`
- Session-id capture: `src/integration/ai/providers/_engine/{persist-session-id,session-id}.ts`
- `--resume` pass-through: per-adapter in `src/integration/ai/providers/{claude,codex,copilot,opencode,grok}/headless.ts`
  (`opencode` spells it `-s <id>`; `grok` spells it `-r <id>`; a stale id falls back to a cold spawn instead of failing the task — Grok's stale wording is "session not found" / 404 restore)
- Cap: `settings.harness.rateLimitRetries` (0–10)

---

### 9. Sprint contracts (testable success up-front)

**Rule.** Before the AI touches a task, a verify script runs and records a baseline. After the AI commits,
the same script runs again with an attribution algorithm — the harness rejects work that regresses passing
tests, but does not block the AI for pre-existing failures.

**Source.** Anthropic — Harness Design: _"Sprint contracts define testable success up-front. Grade against
concrete criteria with hard thresholds — any failed criterion triggers rework."_

**ralphctl status.** `applied`

**Where it lives.**

- Pre-task verify + post-task verify: `src/application/flows/implement/leaves/`
- Attribution algorithm (`clean` / `regressed` / `baseline-broken` / `fixed-baseline`): implement leaves
- Scripts collected by the `detect-scripts` flow: `src/application/flows/detect-scripts/`

**Deviation — structured verify gates (WS3).** When a repo configures `Repository.verifyGates` (per-module
`{ pathPrefix, command, timeoutMs? }` gates), pre/post are deliberately ASYMMETRIC in scope: pre-verify runs
ALL gates (the baseline snapshot needs the complete picture), while post-verify runs only the gates whose
`pathPrefix` matches the attempt's diff footprint (`git diff --name-only HEAD` + untracked), running past a gate that
was already red and stopping at the first one that rejects the work. This
is a scope optimisation — a monorepo verifyScript pays every module on every run; the gates let post-verify
pay only the modules the diff touched. Attribution stays like-vs-like, gate by gate: because post's executed set ⊆
pre's executed set (post is a diff-scoped subset of the full set pre ran), a gate that was green before and red
after is `regressed`, even when another gate was already red. The legacy single `verifyScript` normalises to one
catch-all gate (`pathPrefix: ''`), so the non-gated path is byte-for-byte the old behaviour. CRITICAL: a footprint
probe failure or an empty footprint falls back to running ALL gates — a gate is never silently skipped.

**Deviation — skip pre-verify on fresh setup (WS6, opt-in).** With `settings.harness.skipPreVerifyOnFreshSetup`
on (default off), the FIRST pre-task verify of a run synthesizes a green baseline (instead of re-running the
gate) when this launch's own setup script already verified that repo green and the tree is clean — the owner
asserts "my setup script verifies the tree", trading the strict pre/post symmetry for the redundant first-task
gate run. Default-off keeps the symmetry intact for everyone who has not made that assertion.

**Deviation — confirm re-run on a red post-verify gate.** This is "don't blame the AI for pre-existing
failures" extended to flaky ones: a post-task gate that fails once is re-run once on the same tree. A green
re-run is recorded as a flake (`VerifyRun.flakyFailure`, attribution `clean`) rather than `regressed`; a
deterministic regression fails both runs and is still `regressed`, so the hard threshold is unchanged —
nothing is loosened, only a red that does not reproduce is reclassified. Timeouts, spawn errors, a red run
that changed the tree (fingerprinted before and after) and a gate that was already red are never re-run. See
`WORKFLOWS.md § Confirm re-run on a red post-verify gate`.

---

### 10. Native context file per provider

**Rule.** Each AI CLI discovers its context file from cwd (`CLAUDE.md`, `.github/copilot-instructions.md`,
`AGENTS.md`). The harness writes one file per distinct provider — no symlinks, no pointer schemes.

**Source.** ralphctl design decision — the Anthropic articles motivate cwd-anchored externalized state but
do not discuss per-CLI context-file auto-discovery.

**ralphctl status.** `applied`

**Where it lives.**

- Fan-out: `src/application/flows/readiness/` fans out across every uniquely referenced provider
- One file per provider: `CLAUDE.md` / `.github/copilot-instructions.md` / `AGENTS.md` (`openai-codex`,
  `opencode`, and `xai-grok` share `AGENTS.md` — the cross-tool convention — so a mixed config runs the
  write pass once per sharer against that one path; see `SECURITY.md`)
- No symlinks by convention: `CLAUDE.md § Security & Safety`

---

### 11. Iterative review (cheap check often)

**Rule.** Run the cheapest check after each meaningful change, not at the end of the whole diff. The harness
check gate is the deployed form of this loop; the same posture belongs inside each phase's work.

**Source.** Zhang & Xia (martinfowler.com) — Structured Prompt Driven: iterative review concept.

**ralphctl status.** `applied`

**Where it lives.**

- Check gate: the harness runs the project's check script between attempts (`src/application/flows/implement/`).
- Task ordering: `src/integration/ai/prompts/_partials/task-sizing.md` puts the least certain independent
  task first, so the riskiest assumption is tested early. No bundled skill carries this rule — a skill that
  restated it contradicted the plateau directive and plan's foundation-first order.

---

### 12. Alignment before output

**Rule.** Name the entities, boundaries, and seams the change touches before generating code, tasks, or
acceptance criteria. "Big blob" output is a failure to align first.

**Source.** Zhang & Xia (martinfowler.com) — Structured Prompt Driven: alignment concept.

**ralphctl status.** `partial`

**Where it lives.**

- Prompt-owned, per flow: refine and ideate require explicit in / out / deferred scope boundaries before
  approval (`src/integration/ai/prompts/refine/template.md`, `ideate/template.md`). No cross-phase skill
  repeats it — a bundled one batched questions and forced a restate round against those flows' protocols.

---

### 13. Abstraction-first

**Rule.** Design the shape of the change (entities, boundaries, seams) before generating code, tasks, or
acceptance criteria.

**Source.** Zhang & Xia (martinfowler.com) — Structured Prompt Driven: abstraction-first concept.

**ralphctl status.** `partial`

**Where it lives.**

- Plan: the foundation-first task order and `_partials/task-sizing.md` carry the shape-before-code step;
  `ralphctl-codebase-design` is the opt-in skill for module and seam placement in plan and implement.
- Refine deliberately stops short of it: refine elicits requirements and leaves entities and file
  boundaries to plan.

---

### 14. Minimal scaffolding; remove one component at a time as models improve

**Rule.** Every harness component encodes an assumption about what the model cannot do unaided. Stress-test
that assumption on every model release. Remove non-load-bearing pieces one at a time, with measurement.

**Source.** Anthropic — Harness Design: _"Find the simplest solution possible, and only increase complexity
when needed. Every component encodes assumptions about model limitations. Stress-test assumptions; they can
go stale quickly as models improve. Remove one component at a time when simplifying. Re-examine entire
harness when new model releases; strip non-load-bearing pieces."_

**ralphctl status.** `partial`

**Where it lives.**

- Audit trigger is mechanized: `tests/unit/business/task/escalation-map.test.ts` fingerprints the three
  provider model catalogs and fails `pnpm verify` the moment one changes — see the "Model-bump audit
  checklist" below.
- Measurement for "remove one component, with measurement": the opt-in eval harness (`pnpm eval compare`,
  `scripts/eval/`, `.claude/docs/EVALS.md`) runs a baseline and a candidate arm (a prompt directory or a
  model) over fixed fixtures and reports a paired difference with a confidence interval. It covers four
  headless flows — evaluate, implement, detect-scripts, select-candidate — and nothing in CI or `verify`
  runs it.

**Note — parallelism as above-the-chain orchestration.** The `maxParallelTasks > 1` parallel
execution was deliberately implemented as `runWaves` — an async orchestrator that sits
**above** the five chain primitives, not as a sixth primitive (`forEachItem` / `parallel`). The
five-primitive rule (`element` / `leaf` / `sequential` / `loop` / `guard`) is unchanged.
`runWaves` never implements `Element` and must never be composed into a `sequential`/`loop`/`guard`.

**Next step.** The trigger is mechanized — a catalog edit fails `pnpm verify` and forces a walk of this
doc's `partial`/`gap` rows before the fingerprint can be updated (see the "Model-bump audit checklist"
below). The measurement tool now exists (`pnpm eval`, above), so what remains manual is the ritual itself:
nothing runs it, and nothing verifies that a flagged non-load-bearing component was actually measured and
removed rather than just glanced at. Closing this
gap means recording the audit's outcome (component kept / removed, with the measurement that justified
it) somewhere durable, not just bumping the recorded hash.

---

### 15. Evaluator over-praises by default; needs heavy tuning

**Rule.** An LLM evaluator out-of-the-box is a poor QA agent — it will identify issues and then talk itself
into approving anyway. The evaluate prompt must name concrete failure modes, weight subjective criteria
heavier than technical defaults, and use few-shot calibration toward harsh grading.

**Source.** Anthropic — Harness Design: _"LLMs are poor QA agents out-of-box. Early signs: identifying
issues then talking self into approving anyway; superficial testing. Fix: read logs, identify judgment
divergence from desired outcomes, update prompts iteratively. Requires significant prompt tuning to avoid
over-praising."_

**ralphctl status.** `applied`

**Where it lives.**

- Evaluator template: `src/integration/ai/prompts/evaluate/template.md`
- Floor rubric single-sourced from `src/integration/ai/evaluation/_engine/floor-dimensions.ts`: five
  dimensions (correctness / completeness / safety / consistency / robustness — any FAIL forces
  `status: "failed"`), with robustness alone carrying an explicit `applicable: false` outcome for
  changes that touch no error/failure path.
- Today's template grades against `{{VERIFICATION_CRITERIA_SECTION}}` and the verify-script outcome, opens
  with "Skepticism is your default", pins the five-dimension floor rubric above, and carries an explicit
  "Evaluator failure modes to resist actively" block naming talking-self-into-approval, superficial testing,
  crediting incomplete work, and rubber-stamping on a green verify script. Status moved `gap` → `applied`.
- **Shared partials (2026-09).** The failure-modes block is no longer template-embedded prose — it is the
  shared `_partials/evaluator-failure-modes.md`, injected via `{{EVALUATOR_FAILURE_MODES}}` so any other
  template gains the same discipline by wiring the one placeholder. A second shared partial,
  `_partials/evaluator-grading-rules.md` (`{{EVALUATOR_GRADING_RULES}}`), carries the grading rules both
  `evaluate` and `evaluate-continuation` apply identically (verify-script scope, `UNVERIFIED:` criteria, the
  critique format). The earlier Phase 0 checkpoint (a placeholder all-`failed` `signals.json` written before
  verifying) is removed — a session that dies mid-analysis is recovered by the corrective retry, and the
  placeholder risked being graded as a verdict.
- **Pre-existing carve-out.** A floor-check defect the change did not cause — judged by cause, not file
  location, so an untouched caller the change breaks still fails — is recorded as `pre-existing` in the
  dimension's `finding` and does not fail it. A violated criterion or unmet step still fails, and an unclear
  case counts as the change's own, so the carve-out cannot become a way to wave defects through. Source: the Claude Code review post (RESEARCH-REFERENCES.md).

---

### 16. Context reset vs compaction for long sessions

**Rule.** Decide explicitly — before a session starts — whether the AI should assume a fresh context window
or continue from a prior one. Ambiguity here causes the AI to behave as though it has context it doesn't, or
to compact unnecessarily.

**Source.** Anthropic — Harness Design: the article reports that Claude Sonnet 4.5 exhibited context anxiety
strongly enough that compaction alone was insufficient (context resets became essential), and that Opus 4.5
largely removed that behavior, allowing context resets to be dropped; automatic compaction handles context
growth in continuous sessions with capable models.

**ralphctl status.** `applied`

**Where it lives.**

- Session scoping: `src/application/session/session.ts` (`AsyncLocalStorage` per runner call)
- Interactive flows (refine / plan / ideate) hand off a full session to the AI CLI; the AI decides how to
  handle its own context.
- Prompt templates now state the convention explicitly: `plan` / `ideate` open with "No prior context is
  assumed — … fresh", and `refine` with "No prior context from any earlier session is assumed; read
  `<prior_progress>` below to orient yourself on this sprint".

---

### 17. Cost-benefit framing (evaluator value tied to task difficulty / model capability)

**Rule.** The evaluator adds cost and latency. Its value depends on task difficulty relative to model
capability — and that relationship shifts as models improve. Design flow surfaces so the lighter `ideate`
path is the default for low-stakes work; full `implement` (with evaluator) is reserved for tasks where
the evaluator pays for itself.

**Source.** Anthropic — Harness Design: _"Solo agent (20 min, $9) vs full harness (6 hr, $200) — 20x
expense for substantially better output. Evaluator value depends on task difficulty relative to model
capability. Boundary shifts as models improve."_ Also: _"The space of interesting harness combinations
doesn't shrink as models improve. Instead, it moves."_

**ralphctl status.** `applied`

**Where it lives.**

- `ideate`: `src/application/flows/ideate/manifest.ts` — `costHint: 'single AI session — fast, low token spend'`
- `implement`: `src/application/flows/implement/manifest.ts` — `costHint: 'generator–evaluator loop per task — higher token spend, independently verified output'`
- `review`: `src/application/flows/review/manifest.ts` — `costHint: 'one AI session per revision cycle — cost scales with the number of feedback rounds'`
- `FlowManifest.costHint` field (`src/application/registry.ts`) — optional factual hint surfaced in the Flows menu.
- `ActionMenu` (`src/application/ui/tui/components/action-menu.tsx`) — renders `costHint` dimmed beneath the focused row's description; unfocused rows stay compact.

---

### 18. Every harness component encodes assumptions about model limits; re-audit on model bumps

**Rule.** When a new model version ships, walk every `partial` and `gap` row in this doc and re-evaluate
every `applied` row's load-bearing status. Components that were necessary for Opus 4.5 may be overhead for
Opus 4.7.

**Source.** Anthropic — Harness Design: _"Re-examine entire harness when new model releases; strip
non-load-bearing pieces."_

**ralphctl status.** `partial`

**Where it lives.**

- Audit trigger is mechanized, not a ticket convention: `tests/unit/business/task/escalation-map.test.ts`
  fingerprints the three model catalogs (`domain/value/settings-models/{claude,codex,copilot}.ts`) and
  fails `pnpm verify` the moment a catalog changes — see the "Model-bump audit checklist" below. This doc
  remains the home for the checklist content itself.
- Durable trace: an eval run's `results.json` (git SHA, prompt-template hash, fixture-set hash, per-arm
  model rows, per-trial grades) is the comparable record a model-bump audit can point at — see
  `.claude/docs/EVALS.md`. Running it is still a manual step; nothing enforces that a bump ran one.

**Next step.** The trigger fires automatically; what's still manual is the audit content. Nothing enforces
that the failing test's fix actually walked every `applied` row and re-evaluated its load-bearing status
(§ 14), or that a `gap`/`partial` promotion gets recorded rather than skipped under time pressure. Closing
this gap means the checklist's steps 2–3 (below) leave a durable trace — a commit note or a doc update —
that the walk happened, not just that the hash was bumped.

---

## How to use this doc

**Before structural changes.** Read before adding a chain primitive, a new flow, a new sub-agent, or any
change to `src/integration/ai/providers/_engine/`. The relevant principle section names the risk; the status
tag says how covered ralphctl is today.

**Before model-bump work.** Read the full principle list. Walk `partial` and `gap` rows first — a model
upgrade may close gaps for free. Then walk `applied` rows and ask whether any have become over-built.

**When a `gap` closes.** Update the row's status from `gap` → `applied` (or `partial` → `applied`),
update the "Where it lives" anchor, and remove the "Next step" line. Cross-reference the commit that closed
it.

**Model-bump audit checklist (sections 14 + 18).** The trigger is mechanized, not a ticket convention:
`tests/unit/business/task/escalation-map.test.ts` fingerprints four of the five model catalogs
(`domain/value/settings-models/{claude,codex,copilot,grok}.ts` — OpenCode is excluded, since it has no
built-in ladder to strand) and cross-checks every `DEFAULT_ESCALATION_LADDERS` key/value against its
provider's own catalog. A catalog edit fails `pnpm verify`. When it does, walk this checklist before
updating the recorded hash:

1. **Re-check orphaned rungs.** Did a catalog rename or de-list strand a `DEFAULT_ESCALATION_LADDERS` key
   or destination for its provider? The lockstep assertions catch this — fix the ladder, do not just bump
   the hash.
2. **Walk the `partial` / `gap` rows.** For each, ask "has the new model closed this gap unaided?" Promote
   `gap` → `applied` where it has.
3. **Walk the `applied` rows.** For each, ask "is this component still load-bearing against the new model, or
   is it now overhead?" (§ 14 — remove non-load-bearing pieces one at a time, with measurement.)
4. **Update the recorded fingerprint** in the test only after steps 1–3, so the hash bump is a deliberate
   record that the audit ran, not a reflex to make CI green.

**Model-bump audit log.**

- **2026-12-21 — Claude Opus 5.6 / Sonnet 5.6, GPT-6.3 Astra, Copilot December retirements, OpenCode free-tier
  refresh.** Step 1: Claude Code gains `claude-opus-5-6` and `claude-sonnet-5-6`; Haiku now climbs Sonnet 5.6 →
  Opus 5.6. Rows on an older Sonnet or Opus keep their Opus 5.5 top, because Opus 5.6 needs 30-day data retention
  and a built-in rung must not move a working zero-data-retention setup onto a model it can't run. Both ids got a
  CLI-default-effort entry (`medium`). Codex gains `gpt-6.3-astra` (off the ladder, like every astra); the 5.6 ids
  now climb straight to `gpt-6.2-sol`, since Codex switches 5.6 sol and terra off on 2026-12-23. Copilot de-lists
  seven ids; `claude-haiku-4.5` was a ladder key and none was a destination, so the key went with the id and
  `RETIRED_MODEL_REMAPS` moves persisted rows to GitHub's named successors. Fingerprints for the Claude, Codex and
  Copilot catalogs were re-recorded after this walk. Step 2: the only `partial` rows are §14 and §18, the audit
  mechanism itself; there are no `gap` rows. Step 3: no `applied` row was re-measured and none removed. Preset
  efforts carry over from 5.5 unchanged: Anthropic's start point for Opus 5.6 and Sonnet 5.6 is `medium`, so the
  `high` / `xhigh` deep-flow rows stay our judgment, and the effort sweep (`EVALS.md`) is still owed.

- **2026-11-21 — Copilot 2026-11-16 retirements, GPT-6.2 on Codex and Copilot, Claude Fable 5.2, OpenCode
  free-tier refresh.** Step 1: Copilot de-lists `claude-opus-4.8`, `claude-opus-5` and `gpt-5.6-terra`; all
  three were Copilot ladder keys and none a destination, so the keys went with the ids and
  `RETIRED_MODEL_REMAPS` moves persisted rows to `claude-opus-5.5` / `gpt-6.1-terra`. The same slugs stay live
  on Claude Code and Codex, so those remaps are provider-guarded. Codex gains `gpt-6.2-sol`, `gpt-6.2-astra`
  and `gpt-6.1-terra`; `gpt-6.2-sol` is the new top rung (`gpt-6-luna`, `gpt-6-sol`, `gpt-6.1-sol` and
  `gpt-5.6-sol` climb to it), so `gpt-6.1-sol` gained a key and every former `gpt-6.1-sol` destination moved.
  Astra stays off the ladder. Claude gains `claude-fable-5-2` with no rung (Fable stays opt-in), and its
  CLI-default-effort table gains the Fable 5.2 entry. OpenCode is outside the fingerprint and has no ladder;
  its catalog refresh stranded nothing. Fingerprints for the Claude, Codex and Copilot catalogs were
  re-recorded after this walk. Step 2: the only `partial` rows are §14 and §18, the audit mechanism itself;
  there are no `gap` rows. Step 3: no capability was added that touches an `applied` row, so none was
  re-measured and none removed. The same pass re-read every preset effort row against vendor guidance, the
  model-capability assumption each row encodes: many rows were carried over from earlier models. Opus 5.5
  `plan` / generator rows and the Fable 5.2 frontier rows moved from `xhigh` / `max` to `high` (`high` is
  the start point for Fable 5.2 only; for Opus 5.5 it is our judgment over Anthropic's `medium` start; reserve
  the top levels for a measured gain), Haiku 5.5 `refine` / `readiness` and Sonnet 5.5 `readiness` from `low`
  to `medium`, Luna `refine` / `readiness` rows in the only and strong-gate presets to `high`, and every Grok row onto `grok-4.7`, which bills the
  same as 4.5 / 4.6. Opus 5.5 evaluator rows stay at `xhigh` (`copilot-frontier`'s drops from `max`): no vendor page speaks to reviewer roles. These are
  vendor start points, not measured on this harness, so an effort sweep (`EVALS.md`) is still owed before
  any row is trusted as tuned.

- **2026-10-17 — Copilot Haiku 5.5, the Copilot 2026-11-16 batch announced, Grok effort menus.** Step 1:
  `claude-haiku-5.5` joins the Copilot catalog (Copilot CLI 1.0.94+) and climbs to Sonnet 5.5; its effort
  list mirrors Claude Code's Haiku 5.5 and is unverified against `listModels()`. GitHub retires
  `claude-opus-4.8`, `claude-opus-5` and `gpt-5.6-terra` on 2026-11-16; they stay listed until then, but
  the Copilot ladder now climbs `gpt-5.6-luna` straight to `gpt-5.6-sol` (terra keeps its own rung for
  pinned rows), the Opus 5.5 preset fallback skips 4.8, and the older retired Opus ids remap to 5.5.
  Nothing was de-listed, so no key or destination was stranded. Grok's model menus (CLI 1.0.62) start
  at `low`, so `none` / `minimal` left the Grok vocabulary and saved rows migrate to `low`; the effort
  rung's target is unchanged. Step 2: the only `partial` rows are §14 and §18, the audit mechanism
  itself; there are no `gap` rows. Step 3: no capability was added that touches an `applied` row, so none
  was re-measured and none removed.

- **2026-10-11 — Codex `gpt-5.5` (2026-10-14) and the Copilot 2026-10-19 batch retired.** Step 1: Codex
  drops `gpt-5.5`; Copilot drops `gpt-5.5`, `gpt-5.4`, `gpt-5.4-mini`, `gpt-5-mini`, `gemini-3.7-flash`
  and `grok-4.5`. Each was a ladder key (Codex `gpt-5.5`; the five Copilot GPT / Grok ids) and none a
  destination, so the keys were dropped with the ids — `RETIRED_MODEL_REMAPS` moves persisted rows onto
  GitHub's named successors (`gpt-5.6-sol` / `gpt-5.6-luna` / `gemini-3.8-flash` / `grok-4.6`) and Codex
  `gpt-5.5` onto `gpt-5.6-sol` before they reach the escalation policy. The older Codex remaps that
  targeted `gpt-5.5` were chain-collapsed onto `gpt-5.6-sol`. `grok-4.5` stays a live `xai-grok` id, and
  `gpt-5.4` now retires to different successors per provider, so neither is rewritten in a provider-less
  `escalationMap`; `gpt-5.5` retires to `gpt-5.6-sol` on both, which `unambiguousRetiredSuccessor` now
  accepts as unambiguous. No preset or default pointed at any of them. Step 2: the only `partial` rows are
  §14 and §18, the audit mechanism itself — a retirement closes neither; there are no `gap` rows. Step 3:
  a pure removal adds no capability, so no `applied` row was re-measured and none removed.

- **2026-10-11 — Claude Haiku 5.5 / Copilot Opus 5.5.** Step 1: `claude-haiku-5-5` joins the
  claude-code catalog and becomes the bottom of the claude-code ladder (Haiku 5.5 → Sonnet 5.5 → Opus
  5.5); `claude-haiku-4-5` stays catalogued and keyed (→ Sonnet 5.5) so pinned rows still escalate.
  Nothing was de-listed, so no key or destination was stranded. `CLAUDE_CLI_DEFAULT_EFFORT` gained Haiku
  5.5 at `medium`; unlike Haiku 4.5 it is effort-capable (all five levels), so it is not in
  `CLAUDE_EFFORTLESS_MODELS`. The Copilot catalog is unchanged, but GitHub's plan tables show Opus 4.8,
  5 and 5.5 gated identically (none on Pro), which refuted the "4.8 reaches more plans" rationale: the
  Copilot ladder now tops out on `claude-opus-5.5` (Sonnet 5.5, Sonnet 5, Opus 4.8 and Opus 5 climb to
  it) and `COPILOT_OPUS` moved with it. No Copilot Haiku 5.5 id was added — unverified. The context-window
  table now records the bare `claude-opus-4-8` / `claude-fable-5` ids at 1M (Claude Code runs Opus 4.7+
  and Fable at 1M natively), which makes the `[1m]` ids redundant; they stay for pinned configs. Step 2:
  the only `partial` rows are §14 and §18, both the audit mechanism itself — a new cheap tier does not
  close them; there are no `gap` rows. Step 3: no `applied` row was re-measured and none removed. The
  fast / economic Claude presets moved their light flows (refine / readiness / createPr) to Haiku 5.5;
  readiness drives the eval harness's `detect-scripts` row, so the default eval arm now runs it on Haiku
  — the first thing to compare in an eval sweep (`EVALS.md`).

- **2026-10-03 — GPT-6.1 Sol / Copilot Sonnet 5.5 + Copilot deprecations.** Step 1: `gpt-6.1-sol`
  joins the Codex and Copilot catalogs and replaces `gpt-6-sol` as the Codex ladder top (`gpt-6-luna`,
  `gpt-6-sol` and `gpt-5.6-sol` now climb to it). `claude-sonnet-5.5` joins the Copilot catalog and
  becomes its Sonnet rung (Haiku → Sonnet 5.5 → Opus 4.8; Sonnet 5 keeps its rung to Opus 4.8). The
  2026-10-02 Copilot deprecation removed `gemini-3.5-flash`, `gemini-3.6-flash`, `kimi-k2.7-code` and
  `claude-opus-4.7` — the last was a ladder key, dropped with the id, and `RETIRED_MODEL_REMAPS`
  rewrites persisted rows on any of them, so no key or destination was stranded. Rungs that pointed at
  the 2026-10-19-deprecated `gpt-5.5` now go to GitHub's named successors. Step 2: the only `partial`
  rows are §14 and §18, both the audit mechanism itself — a same-family tier bump does not close them;
  there are no `gap` rows. Step 3: `applied` rows reviewed — same architecture, newer tiers inside the
  existing families; no component was identified as newly non-load-bearing, no removals. The per-model
  effort tables (`COPILOT_MODEL_EFFORT_LEVELS` / `CODEX_MODEL_EFFORT_LEVELS`) gained both ids.

- **2026-09-30 — Claude Sonnet 5.5.** Step 1: `claude-sonnet-5-5` joins the claude-code catalog only (the
  Copilot CLI does not serve it) and becomes the Sonnet rung of the claude-code ladder (Haiku → Sonnet 5.5 →
  Opus 5.5). `claude-sonnet-5` stays catalogued and keyed (→ Opus 5.5) so pinned rows still escalate;
  nothing was de-listed, so no key or destination was stranded. `CLAUDE_CLI_DEFAULT_EFFORT` gained Sonnet
  5.5 at `medium` (the Claude Code default, which differs from the API's `high`). Step 2: the only
  `partial` rows are §14 and §18, both the audit mechanism itself — a same-family tier bump does not close
  them; there are no `gap` rows. Step 3: no `applied` row was re-measured against Sonnet 5.5 and none was
  removed — §14 requires measurement before removal, and Sonnet 5.5's recalibrated effort levels make the
  presets' Sonnet effort columns the first thing an eval sweep (`EVALS.md`) should check.

- **2026-09-22 — Opus 5.5 / Fable 5.1 / GPT-6 (Sol, Luna, Astra) refresh.** Step 1: `claude-opus-5-5` is
  now the claude-code ladder top (no key, as before); `claude-opus-5` and `claude-opus-4-8` both gained a
  rung up to it. `gpt-6-sol` is now the openai-codex ladder top. `gpt-5.4` and `gpt-5.4-mini` were removed
  from the Codex catalog (retired 2026-08-31) and dropped as ladder keys — a retired model can never again
  be a generator's current model, and `RETIRED_MODEL_REMAPS` rewrites any persisted row pinned to either
  before it would reach the escalation policy — so no stranded key remained. The Copilot catalog lost six
  GitHub-deprecated ids (`claude-opus-4.5`/`4.6`, `claude-sonnet-4.5`/`4.6`, `gemini-3.1-pro`,
  `raptor-mini`) and gained none as rungs — the new Opus 5.5 / Fable 5.1 / GPT-6 Copilot ids are catalog +
  pin-only, not yet reachable on the reference account. No key or destination was stranded; the lockstep
  assertions passed once the escalation ladders were split per provider
  (`DEFAULT_ESCALATION_LADDERS`, replacing the flat `DEFAULT_ESCALATION_MAP`, so a shared slug like
  `claude-sonnet-5` can climb differently on Claude Code vs Copilot). Step 2: the only `partial` rows are
  §14 and §18, both the audit mechanism itself — this bump does not close them; there are no `gap` rows.
  Step 3: `applied` rows reviewed — same architecture, higher-capability models inside the existing Claude
  / Codex / Copilot families (Fable 5.1 and GPT-6 Astra are new price tiers above the existing flagship,
  not a new capability class), so no component was identified as newly non-load-bearing; no removals. One
  correctness fix outside the checklist's three steps: `claudeEffortRung`'s CLI-default table assumed
  `xhigh` for Opus, which was already wrong — earlier Opus / Sonnet 5 / Fable default to `high`, and Opus
  5.5 to `medium` — caught because ralphctl now stamps an explicit effort on every flow rather than
  trusting the CLI default (see `AI-SETTINGS.md § Effort resolution`).
- **2026-09-22 — Grok 4.7 refresh.** Step 1: `grok-4.6` was the ladder top and is now an intermediate
  rung (`grok-4.5` → `grok-4.6` → `grok-4.7`); no key or destination was stranded.
  `grok-4.7-build-fast` is catalog-only (same model, 2× token price) and has no rung. Step 2: the
  only `partial` rows are §14 and §18, both the audit mechanism itself — a same-family tier bump
  does not close them; there are no `gap` rows. Step 3: `applied` rows reviewed — same
  architecture, a higher-capability model inside the existing Grok family, so no component was
  identified as newly non-load-bearing; no removals.
- **2026-07-26 — Claude Opus 5 / GPT-5.6 (Sol, Terra, Luna) refresh.** Step 1 (orphaned rungs) is
  mechanized and passed — `DEFAULT_ESCALATION_MAP` was updated in lockstep with the catalog edits, no
  stranded key/destination. Step 2: the only `partial`/`gap` rows in this doc are §14 and §18, both
  self-referential to this audit mechanism — neither is closed by a same-generation model tier bump, so
  no promotion. Step 3: rows 1–13 and 15–17 (`applied`) reviewed — this bump is a same-architecture tier
  refresh (higher-capability models within the existing Claude / Codex / Copilot families, not a new
  capability class), so no component was identified as newly non-load-bearing; no removals.
