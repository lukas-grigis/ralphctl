# Performance & Limits

> On-demand reference (split out of `CLAUDE.md`). Read when working on the scheduler / parallel waves,
> rate-limit retry, the iteration budget, plateau escalation, the trace buffer, the progress journal,
> the learning ledger, or environment / release mechanics.

**Implement runs tasks in dependency order; parallel execution is opt-in.** `Task.order` (set as `i + 1` at parse
time by `parseTaskList` in `src/integration/ai/prompts/_engine/parse-task-list.ts`) is the
intra-level tiebreak; `Task.dependsOn` carries the dependency edges (the planner emits them as
`blockedBy` in the wire format and `parseTaskList` resolves them onto `dependsOn`). Graph validity —
unknown dependency / self-edge / cycle — is owned by `validateTaskGraph` (`src/domain/entity/task-graph.ts`)
and enforced at **both** boundaries: `parseTaskList` calls `scheduleIntoWaves` (Kahn's algorithm by
dependency level, `Task.order` ASC within each level) and rejects the task list on a bad graph, and
`resolveImplementQueue` (`src/application/ui/shared/launch/implement.ts`) re-runs `scheduleIntoWaves`
at launch so a cyclic / dangling sprint fails fast with the rendered `TaskGraphIssue` rather than
silently surfacing as an empty "No tasks to implement" queue. When `settings.concurrency.maxParallelTasks === 1`
(the default), the scheduled levels flatten into one serial queue — byte-for-byte the prior behaviour.
When `maxParallelTasks > 1` (range 1–5, Zod-clamped), the above-the-chain orchestrator `runWaves`
(`src/application/chain/run/wave-scheduler.ts`) runs each dependency wave's tasks concurrently up to
that cap; waves stay strictly sequential (wave k+1 starts only after every branch of wave k settled and
merged). A run in which a branch errored still runs the later waves and the epilogue, then ends failed naming the
task. Each task runs in its own isolated git worktree at `<sprintDir>/worktrees/wt-<taskId>`, forked from the
sprint-branch tip; the repo's `setupScript` runs inside each fresh worktree (a worktree has none of the main repo's
build artefacts), bracketed by a working-tree check (`worktree-setup-tree.ts`, a status snapshot before + after,
plus a discard-and-reread only when the script actually introduced something): what the script changes there is
matched against the main checkout's own recorded post-setup answer, never by re-reading the main checkout (sibling
folds change it mid-wave). A path the main checkout already saw is discarded before the task's commit; an unseen
path (or a status that can't be read) blocks only that task — it never hard-aborts the wave. Each worktree's commit
is folded onto the single shared sprint branch (`git merge --ff-only`, else `cherry-pick`) through one serialised
in-process fold queue, so a multi-task parallel sprint lands as one PR. When two same-wave tasks touch the same
file the first folds cleanly; the second's cherry-pick conflicts → that task transitions to `blocked` (`cherry-pick
--abort`, siblings stay `done`); a relaunch re-forks from the advanced tip and usually succeeds. Waves partition on
dependency edges, not file overlap — conflict is resolved at fold time, not scheduling time. The sprint lock
(`repoLockFile(locksRoot, sprintDir)`) spans prologue + waves + epilogue using the same lock key as the serial
path, so a serial and a parallel run of the same sprint mutually exclude. The wave fan-in updates only the one task
each branch actually settled, so a branch that fails or aborts mid-wave can neither revert itself nor an
already-`done` sibling the same wave already completed; a block or attempt that branch had already saved to disk
right before failing is picked back up by the epilogue's `adopt-persisted-blocks` step ahead of its task-list
write. A task is recorded `done` only once its fold landed the commit, so commits durably folded before an abort
(or a crash) are never re-executed on relaunch, and an unfolded one is never recorded as done. Concurrent appends
to `progress.md` and the learnings ledger are serialised through one in-process mutex (no torn lines under
fan-out). Launch then applies a status-only stable override: `in_progress` tasks first (so a resumed sprint picks
up the previously aborted task before any fresh work), then `todo`; V8's stable sort preserves dependency order
within each status group. A `dependency-gate` leaf at the head of every per-task subchain enforces the prerequisite
contract at run time: if a `dependsOn` task is `blocked`, the dependent transitions to `blocked` with `blockKind:
'upstream'` and the subchain body is skipped — no AI spawn wasted. A prerequisite that is merely unsettled (a
parallel branch that failed before settling) leaves the dependent `todo` for a later launch instead, since no
unblock would ever re-arm that block. `BlockedTask.blockKind: 'upstream' | 'own'` is the structural discriminant;
`isUpstreamBlocked` reads it — never the reason-string prefix. Legacy `tasks.json` entries without `blockKind` are
migrated at read time. The gate is status-only and works in both the serial and parallel paths. Block is transitive
by construction (A → B → C cascades automatically). Unblocking the root prerequisite cascade-unblocks the entire
upstream-blocked subtree in one action (`unblockTaskUseCase` calls `upstreamBlockedDependents` and rewrites the
list atomically); own-failure blocks are never auto-cleared.

**Rate-limit retry is adapter-side.** The headless provider wrapper at
`src/integration/ai/providers/_engine/rate-limit-backoff.ts` sleeps with exponential delay between 429
retries. Per-spawn cap is `settings.harness.rateLimitRetries` (range 0–10). Coordinator pause / resume
events bridge to the EventBus; the TUI's `StatusBanner` (tiered `info` / `warn` / `error`) replaces the
old single-purpose `RateLimitBanner`.

**Stale-resume cold fallback is shared.** When a resumed spawn fails with an error the adapter's
`resumeStaleRe` matches (the provider no longer holds the thread), `run-with-rate-limit-retry.ts` drops the resume
id and respawns cold once, without consuming a rate-limit slot. The gen-eval loop resumes with slim
`implement-continuation` / `evaluate-continuation` prompts that assume the earlier conversation, so the leaves
also pass the full first-turn prompt as `AiSession.coldPrompt`; the cold respawn sends that instead, and a
lost thread costs one fully-briefed spawn rather than a context-free one.

**Idle-stdout watchdog** kills wedged headless AI children past a configurable idle threshold. A stuck Claude
/ Copilot / Codex process cannot strand the harness. The threshold is `settings.harness.idleWatchdogMs`
(60_000–3_600_000 ms, default 300_000 = 5 min), threaded into every adapter's `deps.idleMs` by
`provider-factory.ts`. Raise it for slow first-token models that pause mid-reasoning; lower it on a fast
network / short tasks to reclaim a hung child sooner.

**Resume of aborted Implement runs.** Tasks left in `in_progress` from a prior crash stay `in_progress` and
are queued FIRST on the next launch. The `start-attempt` leaf settles the leftover `running` attempt as
`aborted` (cause `harness-interrupted`, kept in `attempts[]`) then opens a fresh attempt — no manual cleanup
required. An interruption by the harness dying spends no `maxAttempts` slot, nor does an operator stop: when the
operator stops an implement run (quit confirm, Runs `c`, the run view's cancel picker), `InProcessRuns` settles the
attempts that run opened as `aborted` / `user-cancel` once it unwinds (`settle-abandoned-attempts.ts`), so the next
launch does not report them as a crash. Free attempts are capped: `budgetedAttemptCount` lets at most
`MAX_CONSECUTIVE_FREE_ATTEMPTS` (3) in a row go free, and every further one in the streak counts, so a task that
keeps getting interrupted still runs out of budget. When settling the leftover attempt is what exhausts the budget,
the `resume-budget-gate` leaf (right after `dependency-gate`) persists and announces the block before the task body
runs, so the task is skipped like any blocked task and the run continues with the next one. In-process crashes
(`process-crash`) always count. The run view
and Work show the attempt as the budget counts it (`attempt 1/3 · resumed` after a free resume). The only path that
resets a task to `todo` is `task unblock`.

**Crash resume.** Session ids are persisted eagerly: the provider scaffold writes `session-id.txt` the moment
the stream yields the id (Grok reports its id only on the final record, so it lands at exit), and `role-meta.json`
records the spawn's `cwd`. On the recovery path `decideCrashResume` (`business/task/crash-resume.ts`) reads the
newest generator round of the interrupted attempt (or of the predecessor it was itself opened to resume). When
provider, model and cwd all match the current run it seeds `priorGeneratorSessionId` after the attempt reset and
the first turn sends the short `implement-crash-resume` prompt ("you were interrupted; check git status / diff
and continue"), with the full brief as `coldPrompt` so the stale-resume fallback covers a session the provider no
longer has. Any mismatch starts cold with the normal brief. Settling an attempt stamps the last generator session
on `Attempt.sessionId`. Whether each CLI accepts resuming a session killed mid-tool-call is unverified; the
cold fallback is what makes that safe.

**Iteration budget.** `settings.harness` carries:

- `maxTurns` (1–10) — generator-evaluator turns budgeted per attempt
- `maxAttempts` (1–10) — cap on attempts per task before transitioning to `blocked`
- `rateLimitRetries` (0–10) — adapter-side 429 retries
- `idleWatchdogMs` (60_000–3_600_000, default 300_000) — stdio-silence threshold before the idle watchdog
  SIGTERMs a wedged headless AI child
- `correctiveRetries` (1–5, default 2) — bounded in-round corrective nudges the harness issues when a
  generator or evaluator spawn exits without a valid `signals.json` (signals-missing / invalid-json /
  schema-mismatch) before the task self-blocks. Each nudge is a full resumed spawn; capped tighter
  than `maxTurns`/`maxAttempts` because it multiplies spawn cost INSIDE one round. Consumes no turn or
  attempt budget — nudges happen before the turn is recorded. Each rejected file is kept as
  `signals.rejected-<n>.json`. See `contract/_engine/corrective-retry.ts`.
- `plateauThreshold` (2–5, default 3) — consecutive evaluator rounds flagging the same failed-dimension
  set before the loop exits with a plateau warning; score improvement, commit-progress, or
  critique-Jaccard shift can exempt a round from counting. The default (3) is the smallest value that gives
  the generator one round with the change-approach line from `dimension-trajectory.ts` (it fires at a stall
  of `plateauThreshold − 1`) before the attempt escalates; at 2 the attempt plateaus before that line can
  reach a generator prompt. Engineering judgment, not measured — see the rejected row in
  RESEARCH-REFERENCES.md. Must be ≤ `maxTurns` — the plateau window can
  never fill within a single attempt when the turn budget runs out first (escalation and nudge
  would be permanently unreachable). A violating PERSISTED pair self-heals at parse time
  (threshold clamps down to the turn budget, floors permitting) rather than failing the load —
  `maxTurns` 1–2 was valid before the invariant, and a parse failure would brick the TUI and the
  `settings set` repair command on upgrade.

One plateau detector runs: the count-based predicate above, evaluated inside the evaluator turn
(`computePlateauVerdict`, sized by `plateauWindowSize`). Two bolt-on in-loop guard leaves (`loop-diversity-check`,
`entropy-check`) and the `settings.harness.entropyPlateauDetector` knob were removed — both were strictly
subordinate to this predicate (they could only fire on a window it already called stalled), so they added
no reach. `PlateauSource` (`domain/entity/attempt.ts`) still lists `diversity` / `entropy` so persisted attempts
that name them keep parsing; nothing emits them now, and a leftover `entropyPlateauDetector` key in an old
`settings.json` is stripped on read.

Mirrored on `IterationConfig` (`src/application/chain/run/iteration-config.ts`); the chain `loop` predicates
and the headless provider adapter read it.

**Escalation on plateau (and other non-passing exits).** On a plateau or turn-budget-exhausted exit
the gen-eval loop grants one more attempt rather than settling immediately. **Non-passing exits never
block the task** — the escalation policy spends remedies cheapest-first; true exhaustion of remedies
settles done-with-warning. Two `settings.harness` knobs tune it:

- `escalateOnPlateau` (default **`true`**) — flag gate; when off, all non-passing exits keep the
  legacy done-with-warning behaviour (no retry). Despite its name, this flag now gates ALL
  failure-driven escalation: plateau, budget-exhausted, and malformed exits.
- `escalationMap` (default `{}`) — user overrides merged over the built-in ladder. User keys win on
  conflict (allowing redirects) and user-only keys extend the ladder. Self-loops (`{ 'foo': 'foo' }`)
  parse but emit one warn-level log record per entry at settings load.

The escalation policy is a **graduated remedy ladder** (`src/business/task/escalation-policy.ts`)
spent cheapest-first across successive plateau or budget-exhausted exits:
(1) **model escalation** — climbs **one rung per exit** up the generator provider's entry in
`DEFAULT_ESCALATION_LADDERS` (`src/business/task/escalation-map.ts`), merged with any
`settings.harness.escalationMap` override: **claude-code** climbs Haiku 5.5 / Haiku 4.5 → Sonnet 5.6 → Opus 5.6, with
pinned older rows (Sonnet 4.6 → Opus 4.8, Sonnet 5 / 5.5, Opus 5) topping out on Opus 5.5 instead, because Opus 5.6
needs 30-day data retention; **github-copilot** climbs Haiku 5.5 → Sonnet 5.5 → Opus 5.5 (Sonnet 5
also steps to Opus 5.5; rows on the retired Opus 4.8 / Opus 5 ids are remapped to Opus 5.5 at parse time), and its
GPT tiers climb `gpt-5.6-luna → gpt-5.6-sol` (the GPT-6 ids are not rungs; rows on the
retired GPT-5 ids are remapped onto those tiers at parse time); **openai-codex** climbs
`gpt-6-luna → gpt-6.2-sol` directly (a pinned `gpt-6-sol` or `gpt-6.1-sol` also steps to it), and so does every pinned 5.6 id; **xai-grok** climbs `grok-4.5 → grok-4.6 → grok-4.7`; **opencode** has no
built-in ladder — only user `escalationMap` rungs apply. Kept in lockstep with
`domain/value/settings-models/` by the catalog-fingerprint verify gate. Each exit re-reads the most-recent
`Task.escalatedToModel` as the generator model, so the policy returns `escalate` repeatedly and the
task climbs through every intermediate rung (bounded by `maxAttempts`).
(2) **effort escalation** — when the generator reaches the top of the model ladder (no stronger rung) the
policy tries a cheaper same-model remedy BEFORE the nudge: raise reasoning effort (`escalate-effort`) to a
**provider- and model-aware target** (`nextEffortRung` in `escalation-map.ts`) when the provider/model
exposes an effort dimension and the generator still has headroom. Claude is model-aware — the rung climbs
one tier above the EFFECTIVE effort: the explicit level, or — only when genuinely unset — the model's own
Claude Code CLI default (`medium` on Opus and Sonnet 5.5 / 5.6, `high` on every older effort-capable Claude
model). Each
firing climbs exactly one tier on `low → medium → high → xhigh → max` (the few models without an `xhigh`
tier, e.g. Sonnet 4.6, go `high → max`), capping at `max`. Copilot
keeps the fixed target `high`; Codex and Grok keep the fixed target `xhigh` (`FIXED_EFFORT_RUNG`) —
`xhigh` is accepted by every codex catalog model and by `grok-4.6` / `grok-4.7` (on `grok-4.5`, which caps
at `high`, the Grok target is capped to that ceiling), unlike the old shared
`high` target, which every codex preset already stamped on implement and so left the rung permanently
spent for them. It stamps
`Task.escalatedToEffort` (no model change), the generator leaf prefers that over the configured `effort` at
spawn, and the next plateau sees the raised effort. Fires twice for the shipped default (`high → xhigh` on
the first plateau, `xhigh → max` on the second — see **Default posture** below) and is strictly bounded
generally — the stamped effort climbs monotonically to the terminal
`max`, from which the rung is spent and falls through to the nudge. Skipped gracefully — straight to the
nudge — when the provider/model has no effort knob (e.g. Claude Haiku) or the generator is already at its
ceiling. `opencode` is excluded from both rungs by design (no `FIXED_EFFORT_RUNG` entry in
`escalation-map.ts`) — it aggregates upstream providers, so there is no `--variant` level this ladder
could stamp that is known valid for the row's model; an OpenCode generator on a plateau falls straight to
the change-of-approach nudge. Grok (`xai-grok`) does have an entry; its model ladder is
`grok-4.5` → `grok-4.6` → `grok-4.7`. The EVALUATOR gets the same effort rung in lockstep, computed independently: whenever the
generator's `escalate-effort` fires, `decideEscalation` also calls `nextEffortRung` against the
evaluator's OWN provider/model/effort triple (never copied from the generator's target) and, when it
returns a target, stamps `Task.escalatedToEvaluatorEffort` alongside `escalatedToEffort` in the same
persist. The evaluator's MODEL never changes — only its reasoning effort advances, at the same attempt
boundary as the generator's rung. Absent when the caller supplies no evaluator context, the evaluator
provider/model has no effort dimension, or the evaluator is already at its own ceiling; it never fires
independently of the generator's own `escalate-effort` event.
(3) **change-of-approach nudge** — a single same-model **"change your approach" directive**
(`{{PLATEAU_DIRECTIVE_SECTION}}` in the implement prompt) stamped `escalatedFromModel === escalatedToModel`.
The directive is gated on that same-model marker, NOT on a model bump: a bump hands the stronger model the
targeted `priorCritique` instead, decoupling the "abandon your approach" directive from escalation so it is
reserved for the top-of-ladder case where there is no fresh capability to lean on.
(4) **best-of-N rung** — a further plateau or budget-exhausted exit after the nudge (`escalatedFromModel
=== escalatedToModel === generatorModel`, i.e. already nudged at the top) grants a `best-of-n` remedy when
`settings.harness.bestOfNCandidates` is `2`-`4` (default `2`) and the task has not already been granted one
(the durable `task.bestOfNGranted` stamp guarantees once-per-task). The granted attempt samples N
candidates on the unchanged model — see "Best-of-N rung" in `WORKFLOWS.md` for the candidate-sampling
composite. A further exit after a spent or declined best-of-N grant tops out — keeping the work. The five
`*-economic` presets pin `bestOfNCandidates: 0` to opt out, in which case a further exit after the nudge
tops out directly.

**Routing by exit kind.** `plateau` and `budget-exhausted` exits (including the synthesized budget-
exhausted when no leaf set `lastExit`) both go through `decideEscalation`. A `malformed` exit —
evaluator failure, not generator's — gets a plain same-model fresh-attempt retry (no ladder rung burned)
while the attempt budget remains, falling back to done-with-warning at the cap.

**Attempt budget and legacy tasks.** Newly-planned tasks carry `task.maxAttempts` stamped at plan time
(`settings.harness.maxAttempts` at the moment of planning). Legacy tasks planned before that stamp was
introduced have `task.maxAttempts === undefined`; `decideEscalation` and the per-task loop cap both fall
back to `settings.harness.maxAttempts` so the attempt budget binds for them too.

**Default posture: effort rung (twice), nudge, then best-of-N.** The shipped default generator model
(`claude-opus-5-6`) has no key in `DEFAULT_ESCALATION_LADDERS['claude-code']`, so the harness never
model-escalates it. The effort rung IS live for the default posture, though, and fires twice: the
generator's effort is left unset in `DEFAULT_SETTINGS`, so it resolves through the `implement` flow's
shipped default (`high`, not Opus 5.6's own `medium` CLI default — see
`AI-SETTINGS.md § Effort resolution`); the first plateau at the top of the model ladder raises it to
`xhigh`, and a second plateau (rung still live) raises it to `max` — two live remedies, not just a
directive, where the old fixed `high` target would have been a no-op on every earlier Opus (their CLI
default was already `high`).
A further plateau (opus now at `max`, rung spent) fires the same-model nudge.
Because `bestOfNCandidates` defaults to `2`, a further plateau after the nudge grants a best-of-N attempt
(rung (4) above) before the ladder settles done-with-warning; the five `*-economic` presets pin it to `0`,
so a further plateau after the nudge settles done-with-warning directly for them. See `AI-SETTINGS.md §
Default escalation posture` for how to also activate a live MODEL ladder (economic presets or a custom
escalationMap rung).

The evaluator's MODEL stays frozen for the whole task — the scoring rubric must not shift mid-task, which
would make plateau detection meaningless — but its EFFORT now advances in lockstep with the generator's
effort rung (see bullet (2) above). `Task`'s `escalatedFromModel` / `escalatedToModel` (model bump / nudge
marker), `escalatedToEffort` (generator effort rung), and `escalatedToEvaluatorEffort` (evaluator effort
rung) fields are re-stampable and hold the MOST-RECENT transition; the cost ceiling is enforced by the
ladder top plus `maxAttempts` (each escalate / effort-bump / nudge / best-of-N grant fails the running
attempt, consuming budget), not by a once-per-task cap on retries — the best-of-N grant itself IS
once-per-task (`task.bestOfNGranted`). A non-passing exit with no attempt budget left, or after the
top-of-ladder nudge with the best-of-N remedy off/spent, preserves the work (done-with-warning) — never
blocks.
Cross-provider escalation (e.g. `claude-opus-5-6` → `gpt-6.2-sol`) is intentionally deferred — switching
providers mid-task carries auth / context / tool-availability hazards.

**Verify-gate cost and scoping.** In a measured 23-min single-task sprint, the repo-wide verify script ran four
times per task (harness pre + post + generator in-turn + evaluator in-turn). The following knobs reduce that cost:

- **Verification division of labor** (prompt-level, not a settings key): the generator runs only per-criterion
  commands; the evaluator runs every auto criterion but not the repo-wide script; the harness post-verify is the
  sole authoritative full-gate run. The `PRE_VERIFY_RESULTS` placeholder (implement + continuation prompts) lets
  the generator review the pre-task baseline rather than re-running it.
- **`Repository.verifyGates`** (`VerifyGate[]` — `{ pathPrefix, command, timeoutMs? }`) enables per-module gate
  scoping: pre-task verify runs ALL gates (complete attribution baseline); post-task verify runs only the gates
  whose `pathPrefix` matches the attempt's diff footprint (`git diff --name-only HEAD` + untracked). It runs past a
  gate that was already red and stops at the first gate that rejects the work. A leading `./` or `/` on a prefix is
  ignored (`/`, `./` and `.` mean the repo root). A footprint probe failure or an empty footprint falls back to
  running all gates — a gate is never silently skipped. A monorepo task touching one module no longer pays every
  other module's suite on every verify pass. The legacy single `verifyScript` normalises to one catch-all
  `pathPrefix: ''` gate — non-gated repos are byte-for-byte the prior behaviour. A diff-scoped green post does NOT
  license the next task's carry-baseline pre-verify skip (`ctx.priorPostVerifyOutcome.coveredAllGates`): its
  `success` only covers the gates that ran, so a gate already red outside that footprint would otherwise
  mis-attribute as `regressed` on the next task. Only an unscoped run — legacy script or the run-ALL fallback —
  carries as a whole-tree baseline, and only while HEAD is the commit that run verified (`verifiedHead`).
- **`settings.harness.skipPreVerifyOnFreshSetup`** (default `false`) — skip the FIRST pre-task verify of a run
  when this launch's own setup script already proved the tree green. The skip synthesizes the same green
  `VerifyRun` shape the carry-baseline path produces, so the `PRE_VERIFY_RESULTS` block and attribution fold
  through one code path. Safe only when the setup script actually verifies the tree, not merely installs
  dependencies. See `AI-SETTINGS.md § settings.harness keys`.

Wall-clock per gen-eval round: setup (once at sprint start) + pre-verify + generator turn(s) + evaluator turn(s) +
post-verify + commit. Post-verify dominates for monorepos; `verifyGates` diff-scoping is the highest-leverage knob there.

**Trace ring buffer.** The runner caps `runner.trace` at `MAX_TRACE_ENTRIES = 5_000`
(`src/application/chain/run/runner.ts`). The `TaskRoundStarted` event (carrying `roundN`,
`attemptN`, `totalCap`) drives the `round N/M` display — replacing the old React-ref high-water mark.

**Optional `<sprintDir>/events.ndjson`** — opt-in via `RALPHCTL_DEBUG_TRACE=1`. When enabled, every
implement-style run appends its full trace, bracketed by `=== chain-run <id> <flowId> started <iso> ===` /
`… completed/failed/aborted …` delimiters. `tail -f`-friendly. The sink is bounded (in-memory drain queue
with drop-newer back-pressure) so it cannot OOM under high event rate. Default factory is no-op so unset
envs incur zero memory cost.

**`progress.md` is an append-only journal** of attempt sections under a derived header band. `init-progress-journal`
writes a one-time sprint header at creation; after each `settle-attempt-<taskId>` the `progress-journal` leaf
regenerates the header band and appends one task-attempt section via `renderJournalEntry` (a pure formatter),
writing the whole file atomically. It reads no log files — the canonical state lives in `tasks.json` /
`execution.json`. Writes are best-effort: a failed write retries once, then leaves a visible gap marker. A
journal that exists but can't be read is never regenerated over — the section is appended and the header
goes stale until the next good read.

**Per-round artifacts.** Generator and evaluator prompts land at `rounds/<N>/{generator,evaluator}/prompt.md`
before each spawn; `settle-attempt-leaf` writes `rounds/<N>/outcome.md` after settlement.

**Oversized prior-context section compression.** `PRIOR_PROGRESS`, `PRIOR_LEARNINGS`, and `PRIOR_EPISODES`
are tail-compressed to at most `SECTION_CHAR_CAP` (4,000) characters each before prompt substitution
(`src/integration/ai/prompts/_engine/compress-section.ts`). When a section overflows, the oldest bytes are
dropped and a one-line notice is prepended at the truncation boundary so the model sees where content was
omitted. Bounding these sections at all follows the "Lost in the Middle" finding (Liu et al.,
arXiv 2307.03172): LLMs attend well to the beginning and end of a long context but poorly to the middle, so
letting a section grow unbounded pushes task-critical sections (goal, success-criteria, output contract)
toward that poorly-attended middle; the 4,000-character cap itself is an engineering budget, not a value
from the paper. Keeping the _most-recent_ tail specifically (rather than the head) is a recency heuristic,
not a paper finding — the newest content is judged most relevant, mirroring the same choice the harness
makes for stderr via `BoundedTail`.

**AI signal routing.** `<change>` / `<decision>` / `<learning>` / `<note>` signals accumulate per-attempt on the
implement ctx (`ctx.currentAttempt{Changes,Decisions,Learnings,Notes}`) as the generator / evaluator leaves parse them;
`progress-journal` dedupes each list and `renderJournalEntry` writes the per-attempt `### Changes` / `### Decisions` /
`### Learnings` / `### Notes` subsections (empty subsections are dropped). The same signals also fan out as
`HarnessSignalEvent` on the EventBus for live TUI panels; when `RALPHCTL_DEBUG_TRACE=1` they additionally land in
`<sprintDir>/events.ndjson` for debug — never read back by the harness. A `<learning>` carries a required Insight (
`text`) plus optional `context` (when/why) and `appliesTo` (where); the `### Learnings` subsection renders each as a \*
\*bold Insight\*\* bullet with indented `Context:` / `Applies to:` sub-bullets (omitted when absent) — unlike the flat
single-line bullets for changes, decisions, and notes.

**Procedural memory (learning ledger).** Per-attempt `<learning>` signals are also appended to a
project-scoped append-only NDJSON ledger at `<dataRoot>/memory/<projectId>--<slug>/learnings.ndjson` by
`appendLearningsLeaf` (inserted immediately before `progress-journal` in the attempt-loop body;
best-effort — a write failure is logged, never fatal). Each `LearningRecord` (the single source of
truth at `src/application/flows/_shared/memory/learning-record.ts`) carries `{ v, id, text, context?, appliesTo?, repo,
repoName, taskKind, sprintId, taskId, timestamp, promotedAt }`; `id` is a stable
`sha1(repo|taskKind|normalize(text))[:16]` dedup key and `promotedAt` is `null` on write.
`text` is the Insight (required); `context` (when/why it arose) and `appliesTo` (where it applies) are optional and
render as indented `Context:` / `Applies to:` sub-bullets in `progress.md` and the distilled `## Learnings (ralphctl)`
section. A **`learnings.md` human-readable mirror** sits alongside the NDJSON ledger, rendered by
`mirrorLearningsMd` (`ledger-writer.ts`). It is regenerated **lazily** — never on the hot per-attempt append
path (`appendMemoryRecords`, which only appends + bounds), but at the two checkpoints a human is about to
browse it: sprint close (`refreshMemoryMirrorLeaf`) and the distill flow's `stampPromotedLeaf` after
compaction. The mirror is best-effort — a write failure is logged, the NDJSON append already landed, and the
mirror self-heals on the next render. A one-syscall byte-ceiling guard (`LEDGER_HARD_CEILING_BYTES = 50 MB`,
`rotateIfOverCeiling` in `read-ledger.ts`) prevents loading a pathologically large ledger — an over-ceiling
file is rotated to `.bak` and the mirror render is skipped rather than overwriting a real `learnings.md` with
an empty view. At sprint close — BOTH the explicit `close-sprint` flow and the `review` flow's auto-done path —
an opt-in, human-gated **distill** step (asked only when there are unpromoted learnings, defaults to No) promotes
curated, not-yet-promoted learnings into each provider's native context file via the same per-distinct-provider
fan-out as `readiness` (one file per provider, no symlinks). The AI writes only the reconciled `## Learnings
(ralphctl)` section body; the leaf splices it into the existing file in code
(`business/context-file/splice-section.ts`), so everything outside the owned section stays byte-for-byte and the
confirm gate shows the full spliced diff. `readiness` works the same way: with an existing context file the
`agents-md-proposal` `content` carries only the new H2 sections, which the propose leaf appends (`appendSections`).
The accepted ids are then stamped `promotedAt` so they are never re-proposed. The self-contained distill sub-chain
runs while the sprint is still `review`, so a mid-distill abort leaves it un-closed and re-runnable. Prompt:
`src/integration/ai/prompts/distill-learnings/`; implementation: `src/application/flows/_shared/memory/`.

**Skill suggestions.** The `readiness` flow acts on `SkillSuggestionsSignal`: after `write` and
before `install-readiness-skills`, `offerSkillSuggestionsLeaf` surfaces each suggested skill —
a bundled skill gets an install confirm, an unknown skill gets a scaffold confirm. The human gate is
mandatory; nothing auto-installs. Accepted suggestions persist on `Repository.suggestedSkills`.
Resolution uses the `SkillSource.getByName` lookup on the bundled source.

`settings.ui.notifications.enabled` (default `true`) gates terminal bell + macOS `osascript`.

## Environment variables

| Variable                     | Default        | Range / values   | Purpose                                                                                                                                                           |
| ---------------------------- | -------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RALPHCTL_HOME`              | `~/.ralphctl/` | absolute path    | Override application root (data + config + state)                                                                                                                 |
| `RALPHCTL_SKIP_LEGACY_CHECK` | unset          | any truthy value | Bypass the v0.6.x legacy-layout detector at boot                                                                                                                  |
| `RALPHCTL_DEBUG_TRACE`       | unset          | any truthy value | Enable `<sprintDir>/events.ndjson` debug sink (no-op when unset); also prints the full stack when a CLI invocation fails at the top level (`report-cli-error.ts`) |
| `RALPHCTL_NO_TUI`            | unset          | any truthy value | Suppress implicit interactive prompts inside the implement flow                                                                                                   |
| `NO_COLOR`                   | unset          | any truthy value | Suppress ANSI colors                                                                                                                                              |
| `CI`                         | auto-detected  | any truthy value | Suppress implicit interactive prompts inside the implement flow                                                                                                   |

## Diagnosing an OOM (heap snapshot)

The heap watchdog (`startHeapWatchdog`) warns and sheds in-memory buffers as the V8 old-space
fills, but if the process still aborts (`exit 134`, "JavaScript heap out of memory") the in-memory
buffers vanish with it. To capture _what_ the heap held at the moment of death, relaunch with V8's
near-heap-limit snapshot:

```bash
pnpm dev:heap-snapshot   # = mkdir -p .diagnostics && NODE_OPTIONS='--max-old-space-size=8192
                         #     --heapsnapshot-near-heap-limit=2 --diagnostic-dir=.diagnostics' tsx src/index.ts
```

- **Where the dump lands.** `--diagnostic-dir=.diagnostics` writes the snapshot to `<repo>/.diagnostics/`
  (gitignored). Without `--diagnostic-dir`, V8 writes to the process's **current working directory** — for
  `pnpm dev` that is the repo root, so the script pins it to `.diagnostics/` to keep the tree clean. The
  directory is NOT auto-created, hence the `mkdir -p`.
- **Filename.** `Heap.<YYYYMMDD>.<HHMMSS>.<pid>.<tid>.<seq>.heapsnapshot`.
- **Size.** The file is roughly the size of the live heap — near an 8 GB limit expect a **multi-GB** file
  per snapshot (`=2` writes up to two). Delete `.diagnostics/` when done.
- **Reading it.** Chrome/Edge DevTools → **Memory** → **Load** → pick the `.heapsnapshot` → sort by
  _Retained Size_ / open the _Dominators_ view. A retained-memory leak shows one structure dominating; a
  commit/throughput storm (the failure mode the coalescer fixes) shows transient React Fiber + Ink `Output`
  cell arrays dominating, with every bounded ring buffer small — i.e. nothing is actually _retained_.

For the installed binary instead of `pnpm dev`, set the same flags yourself:
`NODE_OPTIONS='--heapsnapshot-near-heap-limit=2 --diagnostic-dir=/tmp/ralphctl-diag' ralphctl`.

## Release procedure

GitHub Actions auto-publishes on tags `v[0-9]+.[0-9]+.[0-9]+` and `v[0-9]+.[0-9]+.[0-9]+-*` (ref filters
full-match, so the pre-release glob is a separate pattern). Tag must match `package.json#version`;
`CHANGELOG.md` needs a `## [X.Y.Z]` section (the literal-prefix extractor surfaces it). NPM publish uses
`--provenance`. Pre-releases are tags containing `-`, e.g. `v0.20.0-rc.1` — the full suffix must appear in
both `package.json#version` and the changelog heading (`## [0.20.0-rc.1]`); they publish under the `next`
dist-tag, never `latest`, and are flagged `prerelease` on the GitHub Release. `next` is not moved
automatically afterwards — once the matching stable ships, run `npm dist-tag add ralphctl@X.Y.Z next`
(or `npm dist-tag rm ralphctl next`) so `next` never serves a superseded pre-release, and check
`npm dist-tag ls ralphctl` still points `latest` at the last stable.

## References

Principles distilled in `.claude/docs/HARNESS-PRINCIPLES.md`; consult before structural
changes to the chain framework, flow registry, or provider engine. Sources: [Anthropic — Effective
Harnesses](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents), [Anthropic
— Harness Design](https://www.anthropic.com/engineering/harness-design-long-running-apps), [Böckeler
— Harness Engineering](https://martinfowler.com/articles/harness-engineering.html).
