# RalphCTL — Architecture

Function-first Clean Architecture with a chain-of-responsibility framework. For acceptance criteria, see
[REQUIREMENTS.md](./REQUIREMENTS.md). For the chain framework reference, see [KERNEL-DESIGN.md](./KERNEL-DESIGN.md).

## Why this shape

The application is structured as four strictly-layered modules. Use cases are plain functions
(`(props) => Promise<Result<Output, DomainError>>`) — no class instances, no constructor injection, no `this`.
Chains compose use cases into workflows; the chain framework is the orchestration layer, not business logic.

Every workflow ("flow") declares itself once in `src/application/registry.ts` as a `FlowManifest`. The CLI command
builder, the TUI menu, and the launch logic all consume from the same array. Adding a flow is one append — there
is no scattered index file or per-flow boilerplate fork.

## Module layout

```
src/
├── domain/        ← entities, value objects, errors, repository interfaces, signal types
├── business/      ← use cases (function factories) + observability + SCM + version ports
├── integration/   ← adapters: AI providers / prompts / contract / evaluation / skills / readiness probes,
│                    persistence, observability sinks, SCM (gh/glab), version-check, IO helpers
└── application/   ← composition root, chain framework, flow registry + flows, runner + session,
                     observability (chain-runner-bridge), CLI + Ink TUI, demo sandbox seeding
                     (`application/demo/`, CLI-only — not a registered flow)
```

Strict layering — dependencies point one way:

```
application → integration → business → domain
```

Both `domain/` and `business/` are pure: they cannot import I/O-bearing `node:*` modules (`node:fs`,
`node:child_process`, `node:http`, …). Pure modules (`node:path`, `node:url`, `node:util`, `node:assert`,
`node:crypto`) are allowed. `integration/` is where I/O lives. `application/` is the only layer that may import
from anywhere.

ESLint `no-restricted-imports` (in `eslint.config.ts`) enforces every direction plus the invariants CLAUDE.md
lists — no `class` outside `src/domain/value/error/`, no barrels or `export *`, port-shaped names (`*Port`,
`*Adapter`, `*Provider`, `*Sink`, `*Loader`, `*Probe`, `*Reader`, `*Writer`, `*Renderer`, `*Detector`) declared
in a concept's `_engine/` sub-namespace (factory inputs named `*Deps` are exempt), and business use cases
consuming slim sub-ports (`FindById`, `Save`, `Remove`, … under `domain/repository/_base/`) instead of composite
`*Repository` interfaces. `*Output` types are the success-side data shape, not the envelope —
`Result<FooOutput, ErrorUnion>`.

Sibling-isolation holds in three trees, each with one escape hatch:

| Tree                        | Siblings                                                                                            | Cross-sibling route                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `integration/ai/<concept>/` | `prompts/<flow>/`, `providers/<tool>/`, `readiness/<tool>/`, `skills/<source>/`, `agents/<source>/` | `_engine/` — `_partials/` for prompts; per-signal Zod schemas isolated under `contract/_engine/signals/<kind>/`  |
| `business/<module>/`        | `project`, `sprint`, `ticket`, `task`, `feedback`, …                                                | `_engine/` or `_shared/`; the sole universal exception is `business/observability/` (Logger + EventBus)          |
| `application/flows/<flow>/` | one directory per flow                                                                              | none — flows compose port-level vocabulary only; bootstrap selects the concrete provider / probe / skill adapter |

## Bounded contexts (aggregates)

| Aggregate root      | Sub-files on disk                     | Repository interface        |
| ------------------- | ------------------------------------- | --------------------------- |
| **Project**         | `projects/<id>--<slug>.json`          | `ProjectRepository`         |
| **Sprint**          | `sprints/<id>--<slug>/sprint.json`    | `SprintRepository`          |
| **SprintExecution** | `sprints/<id>--<slug>/execution.json` | `SprintExecutionRepository` |
| **Task** (set)      | `sprints/<id>--<slug>/tasks.json`     | `TaskRepository`            |
| **Settings**        | `config/settings.json`                | `SettingsRepository`        |

`Sprint` is split into three sibling on-disk files. `sprint.json` is the planning aggregate (tickets,
requirements, status, project reference). `execution.json` carries the runtime audit — branch name, PR URL,
per-repo setup-script timestamps. `tasks.json` is the canonical task list — the file the chain runner rewrites
on every settlement. The split keeps planning mutations isolated from execution-time writes; corrupting the task
list does not lose the sprint plan.

**`<id>--<slug>` naming.** Entity directories and files are named `<id>--<slug>` (a uuidv7 prefix followed by
a double-hyphen and a kebab handle) — human-readable and still chronologically sortable. Resolvers are
tolerant: `resolveProjectPath`, `resolveSprintDir`, and `resolveMemoryDir` in
`src/integration/persistence/storage.ts` scan the parent directory and prefer the slugged form over a legacy
bare `<id>` form, so old data directories continue to work without manual intervention. Write-side path builders
always produce the canonical `<id>--<slug>` name. Because the readers prefer that name, a launcher that writes sprint
side files (progress.md, logs, worktrees) gets its dir from `ensureCanonicalSprintDir`, which first moves a legacy dir
onto it; `SprintRepository.save` does the same. When both dirs already exist, the legacy dir's entries that the
canonical one lacks move across and a clashing entry stays put — the reconcile never deletes a file. When the move
fails and no canonical dir exists (a Windows handle open inside the legacy dir), both return the legacy dir instead
(`currentSprintDir`), so sprint.json and the side files stay beside tasks.json and the next save retries the move;
the sprint lock reader keys on the same dir. A move that carries task worktrees re-points git's record of each one
(`git worktree repair`, run inside the worktree) — the data migration does the same — or the next `worktree prune`
would drop them.

`Repository` is **nested inside `Project`** as a value object — not its own aggregate. Project carries an array
of repositories (each with `setupScript`, `verifyScript`, `verifyTimeout`, optional `verifyGates` (`VerifyGate[]` —
per-module `{ pathPrefix, command, timeoutMs? }` gates; wins over `verifyScript` when present and non-empty),
optional skill/script hints); mutating a repo goes through `ProjectRepository.save()`.

`Ticket` is nested inside `Sprint` (status flips `pending → approved` during refine).

## Chain framework

> Visual: [diagrams/00-chain-framework.md](./diagrams/00-chain-framework.md)

The `Element` interface plus four factory functions under `src/application/chain/`:

- `element.ts` — the `Element<TCtx>` interface every primitive implements. Carries `name`, optional `label`
  (human-friendly display string for UI surfaces — see below), optional `children` (for composite walk), and
  `execute(ctx, signal?, onTrace?, onStart?): Promise<ElementResult<TCtx>>`. Also carries display-only
  metadata (`kind`, `display`, `maxIterations`) that the step display reads and execution never does.
- `build/leaf.ts` — `leaf(name, { useCase, input, output }, opts?)`. The only seam to a business use case.
  `input` projects ctx → use-case input; `output` merges use-case output → new ctx. Optional `opts.label`
  sets a human-friendly display label on the element and every `TraceEntry` it emits — `name` stays the
  canonical identifier; the TUI step display renders `label` when present and falls back to `name`.
- `build/sequential.ts` — `sequential(name, [elements])`. Threads ctx; aborts remaining on first failure.
- `build/loop.ts` — `loop(name, body, opts)`. Generator-evaluator primitive. `shouldContinue` (pre-iteration)
  and `shouldStop` (post-iteration) predicates exit naturally; `maxIterations` (default 1000) is a hard cap.
  Hitting the cap is an ok-return — callers distinguish budget exhaustion from natural termination via ctx.
- `build/guard.ts` — `guard(name, predicate, body)`. Skips the body when `predicate(ctx)` returns false; emits
  a `skipped` trace entry.

**No `retry` or `onError` decorators** — branching belongs inside a use case or a sub-chain the caller selects.
Retry on rate-limits is an adapter concern (`IterationConfig.rateLimitRetries` on the headless provider wrapper).

The `ChainRunner` (`src/application/chain/run/runner.ts`) wraps one `Element.execute()` call with a status
machine (`idle → running → completed | failed | aborted`) and an event stream
(`started | step | completed | failed | aborted`). Late subscribers added after a terminal state receive a
synthetic replay of every step entry plus the matching terminal event — UI re-attach is lossless. The trace is
ring-buffered at `MAX_TRACE_ENTRIES = 5_000` to bound the per-runner memory footprint on multi-task runs.

**Parallel task execution sits above the primitives, not inside them.** When
`settings.concurrency.maxParallelTasks > 1`, the implement flow dispatches through `runWaves`
(`src/application/chain/run/wave-scheduler.ts`) instead of the serial queue: tasks are grouped into
dependency waves (Kahn-by-level over `Task.dependsOn`), each wave's tasks run concurrently up to the cap
(`flows/implement/parallel-element.ts`), and waves stay strictly sequential. Each task runs in its own git
worktree (`<sprintDir>/worktrees/wt-<taskId>`, `flows/implement/wave-branch.ts`) with a fresh `setupScript`;
commits fold back onto the single shared sprint branch through one serialised in-process queue
(`flows/implement/merge-wave.ts`), so a parallel sprint still lands as one PR. The fan-in (`mergeImplementWave`)
overlays `base.tasks` with ONLY the one task a `completed` branch owns (`ownedTask`, keyed off the branch's
`task-<id>` id) — never a branch's whole `ctx.tasks` list, which `forkCtx` seeds with every task so per-task
leaves can read sibling dependencies. A `failed` branch (killed, errored, or aborted before reaching
`completed`) contributes nothing, so it can neither revert its own task nor, via that full list, an
already-`done` sibling the same wave already completed. A branch whose fold conflicts
re-projects the task to `blocked` and KEEPS its worktree branch ref instead of deleting it, as does a branch
that never completed its fold at all (an abort or a throw after the task settled `done`) — the commits
already landed there and nowhere else. The keep lasts until that task's next launch, when `setupWorktree`
settles the ref (deleted when its commits already landed, moved under `ralphctl-rescue/` otherwise;
worktree refs live on `ralphctl-wt/<sprintId>/<taskId>`, apart from the sprint branch). A worktree branch that settles `blocked` for any reason also
quarantines the rejected working-tree diff, via the same deterministic `git stash` entry (keyed on
`sprintId` + `taskId`) the serial path quarantines a blocked task's diff with between tasks sharing one tree
(`flows/implement/leaves/quarantine-blocked-diff.ts` — `wave-branch.ts`'s teardown calls its
`runQuarantineBlockedDiff` directly, ahead of `git worktree remove --force`, so a worktree's stash survives
the worktree's own removal). The stash family (`gitStashPush` / `gitStashList` / `gitStashPop` / `gitStashInspect`)
lives in `integration/io/git-stash.ts`, behind one in-process mutex; `git-ref-rescue.ts` holds the rescue-ref
helpers. The PARALLEL epilogue (`buildParallelImplementEpilogue`) runs one extra leaf,
`adopt-persisted-blocks` (shown as "Reconcile tasks" in the step tree), before its `saveTasksLeaf`: it re-reads `tasks.json` and substitutes the persisted
row for any in-memory `todo` / `in_progress` task — recovering a block (and a quarantined diff's stash
pointer), an opened attempt, or a landed fold's `done` that a non-`completed` branch had already saved to
disk right before erroring or aborting, which the disjoint fan-in above drops from ctx. It exempts
`AbortError`. A branch holds its own task's `done` write back until the
fold has landed the commit on the sprint branch (`holdOwnDoneWrite`, `wave-branch.ts`); the fold step then
persists it, and a fold conflict persists its block before announcing it — so `tasks.json` never says `done`
for work that exists only on a worktree ref, even across a crash. `restore-blocked-diff.ts` pops the exact stash entry
`Task.quarantinedDiff.entry` names back in, after `pre-task-verify`, only when a generator turn is guaranteed to follow
and the operator's recorded prior-work decision (`Task.quarantinedDiff.nextAttempt`) isn't `fresh` —
matched by the entry's commit id (by message for pointers from older versions), never by stash index, so a sibling
branch's concurrent push can't shift the wrong entry into the wrong worktree. A parallel branch that is cut short
stashes what the worktree holds plus its unlanded commits under the same message before it is removed
(`worktree-teardown.ts`'s `stashInterruptedWork`); when the commits can't be reopened, the push fails or the pointer
can't be written, the worktree is kept on disk instead. `planImplementWaves` (`flows/implement/flow.ts`) returns
`Result.error` on an unschedulable task graph (cycle, self-edge, a genuinely dangling dependency) rather than an empty
wave list, so a bad graph is a reported launch failure, not a run that silently does nothing. `maxParallelTasks === 1`
(the default) flattens the waves into the serial queue — byte-for-byte the prior behaviour.

Each worktree's `setupScript` is also bracketed by a working-tree check (`worktree-setup-tree.ts`) matched
against the main checkout's own post-setup answer (`SetupTreeRecord`, carried on `ctx.setupTreeRecords` —
see § Data Models and `WORKFLOWS.md § Per-worktree setup check`) rather than by re-reading the main
checkout, which sibling folds keep changing mid-wave: a path the main checkout already saw is discarded
from the worktree right after setup, before its task commit — logged at warn, naming the paths and the
remedy — and an unseen path blocks that task (`blockCause: 'worktree-setup-failure'`), or is kept with a
warning under dirty-tree policy `continue`; no recorded answer for the repo blocks the task outright. Past
`SETUP_TREE_SEEN_PATHS_MAX` (200) seen paths, `recordSetupTree` collapses them into covering `/`-terminated
directory entries rather than dropping any; only a list that still doesn't fit is truncated
(`seenPathsTruncated`), and a truncated record is never resumed from.

See [KERNEL-DESIGN.md](./KERNEL-DESIGN.md) for the full contract.

## Session scoping

`src/application/session/session.ts` wraps every chain execution in an `AsyncLocalStorage`-backed scope
(`runWithSession(sessionId, fn)`). Inside any async work spawned during the chain — including deep inside
provider adapters that don't know which chain they're in — `currentSessionId()` returns the owning chain's id.
The Logger and signal sink ports use this to tag every emitted record with the session, so the TUI can route
streams without explicit threading. Outside any chain (one-shot CLI commands, doctor checks),
`currentSessionId()` returns `undefined` and downstream consumers treat the stream as untagged.

## Use cases (`src/business/<module>/`)

Every business operation is a **function factory** with the shape:

```ts
const createDoFoo = (deps: DoFooDeps): UseCase<FooInput, FooOutput> => ({
  execute: async (input, signal?) => {
    /* ... */
  },
});
```

No class instances. The factory closes over its slim-port dependencies; the returned object has only `execute`.
Composition root constructs the factory at startup; chain leaves invoke `execute` via the `leaf` primitive.

Layout (one module per business sub-domain, sibling-isolated):

```
business/
├── project/           ← createProject, deleteProject
├── sprint/            ← createSprint, planSprint, activateSprint, checkPlan (deterministic plan critic),
│                       transitionSprintToReview, transitionSprintToDone, reopenSprint, progress-journal rendering, …
├── sprint/views/      ← read-only views: sprint progress, requirements export, context export
├── ticket/            ← addApprovedTicket, refineTicket, publishToTracker
├── task/              ← startAttempt, settleAttempt, commitTask, unblockTask, run-generator/evaluator/verify turns,
│                       escalation-policy (decideEscalation / applyEscalation), crash-resume (decideCrashResume),
│                       composeTaskEpisodes, summariseEpisodes, …
├── runs/              ← live-run records + recovery: detect / reap / dismiss interrupted runs, outcome stats
├── feedback/          ← applyFeedback, runReviewRoundUseCase (review flow body)
├── context-file/      ← splice-section: `spliceOwnedSection` / `appendSections` — code-side merge of an AI-written delta
│                       into a provider-native context file (distill, readiness)
├── settings/          ← presets + per-provider matrices, resolveEffort, applySettingsKey, adaptAiToAvailableModels, migrations
├── version/           ← cli-metadata, version-check, version-checker (npm poll)
├── scm/               ← issue-fetcher / issue-pusher / pull-request-creator ports
├── interactive/       ← interactive prompt port + InteractiveQueue
├── io/                ← write-file port (atomic + non-atomic shapes)
└── observability/     ← logger / event-bus / event-bus-logger / events / sink
```

## Ports

Service ports live under `business/<module>/` (one folder per cross-cutting concern). Repository interfaces live
in `domain/repository/<aggregate>/`.

| Port                                                          | Folder                              | Concrete adapter                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Logger` + `Sink`                                             | `business/observability/`           | `createEventBusLogger` (re-published as `LogEvent`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `EventBus`                                                    | `business/observability/`           | `InMemoryEventBus` (`integration/observability/`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `HeadlessAiProvider`                                          | `integration/ai/providers/_engine/` | `claude` / `copilot` / `codex` / `opencode` / `grok` adapters under `providers/<tool>/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `InteractiveAiProvider`                                       | `integration/ai/providers/_engine/` | same per-tool adapters (interactive entrypoint)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `ModelAvailabilityProbe`                                      | `integration/ai/providers/_engine/` | per-provider probe, total over `AiProvider` (`buildModelAvailabilityProbes(logger)` in `bootstrap/wire.ts`) — narrows the static catalog to what the account can run; fails open to the full catalog on any error. `opencode`'s probe (`opencode models`) is the one exception permitted to return ids OUTSIDE the static catalog, since the aggregator's reachable set depends on which upstream providers the operator authenticated — and the one whose fallback is lossy (free tier only), so its fail-opens report a `ModelProbeDegradation` that `wire()` logs at warn |
| `PublishSignal` (fn type)                                     | `application/flows/_shared/`        | `createPublishSignal(eventBus, source, taskId?)` — the ONE harness-signal channel (`ai-signal` AppEvent)                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `TemplateLoader`                                              | `integration/ai/prompts/_engine/`   | `FsTemplateLoader` — dev: src tree, bundled: `dist/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `ReadinessProbe`                                              | `integration/ai/readiness/_engine/` | per-tool probes under `readiness/<tool>/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `SkillsAdapter` + `SkillSource`                               | `integration/ai/skills/_engine/`    | per-tool adapter + bundled / project / operator / phase-folder source, composed and resolved by `createResolvedSkillSource`; `parseSkill` extracts a `Skill` from a `SKILL.md`; `checkSkillContract` validates against eight harness rules (S1–S8) — see § Skills subsystem                                                                                                                                                                                                                                                                                                  |
| `SkillCatalogPort`                                            | `integration/ai/skills/_engine/`    | `createSkillCatalog` (`skills/phase/catalog.ts`) — list / enable / disable / update / updateAll over the phase folders, provenance-stamped                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `AgentDefinitionAdapter` + `AgentDefinitionSource`            | `integration/ai/agents/_engine/`    | per-provider adapter (`claude` / `copilot` / `codex` / `opencode` / `grok` under `agents/<tool>/`, all backed by `createFilesystemAgentDefinitionAdapter`) + bundled / operator sources composed by `composeAgentDefinitionSources`; `parseAgentDefinition` extracts an `AgentDefinition` from frontmatter Markdown; `checkAgentDefinitionQuality` flags vague bodies — see § Agent definitions subsystem                                                                                                                                                                    |
| `GitRunner` / `ShellScriptRunner`                             | `integration/io/`                   | `createGitRunner` / `createShellScriptRunner`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `ChildRegistry`                                               | `integration/ai/providers/_engine/` | `createRunChildRegistry` (`application/session/`) — feeds the orphan reaper (`integration/io/orphan-reaper.ts`) and the live-run recorder; `NOOP_CHILD_REGISTRY` in tests and one-shot callers                                                                                                                                                                                                                                                                                                                                                                               |
| `LiveRunStore` / `ProcessLiveness` / `ProcessGroupTerminator` | `business/runs/`                    | `createFsLiveRunStore` (`integration/persistence/live-run/`) / `integration/io/process-liveness.ts` / `integration/io/kill-process-tree.ts` — behind `detectInterruptedRuns`, `reapInterruptedRuns`, `dismissInterruptedRuns`                                                                                                                                                                                                                                                                                                                                                |
| `WriteFile` (port) + `FileLocker` (adapter)                   | `business/io/` / `integration/io/`  | atomic write helper / `createFileLocker`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `IssueFetcher` / `IssuePusher` / `PullRequestCreator`         | `business/scm/`                     | `gh` / `glab` shell wrappers under `integration/scm/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `VersionChecker`                                              | `business/version/`                 | `createNpmVersionChecker` (`integration/version/`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

Shared engine-level helpers (not ports — no interface boundary, but architecturally significant):

- **`attachAbortKill`** (`providers/_engine/abort-kill.ts`) — wires a caller `AbortSignal` to a
  SIGTERM → grace → SIGKILL kill ladder for `stdio: 'inherit'` (interactive) child processes. Shared
  by all five interactive adapters so a TUI cancel consistently terminates the AI child regardless of
  provider.
- **`BoundedTail` / `createBoundedTail`** (`providers/_engine/bounded-tail.ts`) — rolling tail
  accumulator with a configurable byte cap. Used by all headless adapters for stderr
  (`STDERR_TAIL_CAP` = 16 KiB), rate-limit scan windows (`RATE_LIMIT_SCAN_TAIL_CAP` = 8 KiB), and
  forensic body mirrors (`FORENSIC_BODY_TAIL_CAP` = 256 KiB). The NDJSON line-parse accumulator
  (`createCappedLineFeed`, `providers/_engine/line-feed.ts`) shared by all five stream parsers
  (Claude / Copilot / Codex / OpenCode / Grok) is also bounded (`STDOUT_LINE_PARSE_CAP` = 512 KiB) — a
  single large tool-result line can otherwise inflate to tens of MB before a newline clears it.
- **`compressSection`** (`prompts/_engine/compress-section.ts`) — tail-compresses oversized prompt
  sections (`PRIOR_PROGRESS` / `PRIOR_LEARNINGS` / `PRIOR_EPISODES`) to at most `SECTION_CHAR_CAP`
  (4,000) characters, keeping the most-recent tail and prepending a truncation notice.
- **`createScriptedChild`** (`providers/_engine/scripted-spawn.ts`) — fabricates a child process that
  behaves like a spawned AI CLI (stdout/stderr chunks, exit code, kill-ladder signal handling) without
  spawning anything. Two callers: the provider port-conformance suites
  (`tests/integration/ai/providers/conformance/`), which drive every real adapter over a scripted
  transcript so a port regression fails at `pnpm test`; and `ralphctl demo --script`
  (`application/demo/scripted-run.ts`), which replays a canned generator → evaluator transcript
  through the real claude adapter for a reproducible first-run recording.

## Skills subsystem (`integration/ai/skills/`)

Four `SkillSource` implementations compose into one union at launch time (`buildComposedSkillSource` in
`application/ui/shared/launcher.ts`), in a fixed order — bundled → project → operator → phase:

| Source     | Folder                            | Scope                                                                                                                                                                         |
| ---------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bundled`  | `integration/ai/skills/bundled/`  | Committed `ralphctl-*` skills — a bare `SKILL.md` or a folder with `references/`; per-skill `defaultFor` / `recommendedFor` phases (`_engine/registry.ts`'s `BUNDLED_SKILLS`) |
| `project`  | `integration/ai/skills/project/`  | Per-repo `setup`/`verify` guidance materialised from `Repository.setupSkill`/`verifySkill`                                                                                    |
| `operator` | `integration/ai/skills/operator/` | Global, per-provider drop-ins under `<appRoot>/skills/<claude,copilot,codex,opencode,grok>/<name>/SKILL.md`                                                                   |
| `phase`    | `integration/ai/skills/phase/`    | Global, per-flow opt-in folders under `<appRoot>/skills/<flow>/<name>/SKILL.md` — provider-agnostic; the Skills-catalog view's copy-on-enable target                          |

`createResolvedSkillSource` (`_engine/resolve-selection.ts`) wraps the composed union as the single skill-
selection resolution seam: `getForFlow` dedupes by install name keeping the LAST occurrence (so a phase-
folder copy of a bundled name shadows the bundled default — composition order is load-bearing), then
subtracts a per-flow disabled-name set — the customize picker's per-run `skillsOverride` when present,
otherwise the durable `settings.ai.skills[flow].disabled` preference (a run override REPLACES the saved
preference outright, so it can also re-enable a remembered-off skill for one run). `getByName` passes
through unfiltered — it is a name-_resolution_ seam for the readiness flow's `offer-skill-suggestions`
leaf, not an install seam, so opt-out never hides a name from being recognised.

`SkillCatalogPort` (`_engine/skill-catalog-port.ts`, implemented by `createSkillCatalog` in
`phase/catalog.ts`) drives the TUI Skills catalog view (`views/skills-view.tsx`, Home hotkey `K`). The
phase folder IS the enabled/disabled state: `enable` copies a bundled skill's raw folder — `SKILL.md`
plus its support files (via the narrow `BundledSkillRawReader` port's `readFolder` — never round-tripped
through `parseSkill`) — into
`<appRoot>/skills/<flow>/<name>/` and writes a `.provenance.json` sidecar (`phase/provenance.ts`: sha256
of the copied folder, `ralphctlVersion`, `copiedAt`); `disable` removes the folder. The sidecar lets
`list()` classify each install as `manual` (no stamp — hand-dropped), `in-sync`, `update-available` (the
bundle moved on upstream), or `locally-modified` (the operator edited the copy — checked first, so it
always wins over `update-available` and `update`/`updateAll` never silently discard an edit). The
sidecar is catalog-only bookkeeping — no `SkillSource` ever emits or installs it into a session. A
`Skill` is derived from the folder alone: `{ name, description, content }` from `SKILL.md`, plus
`files` (the support files) and `extraFrontmatter` (below).

**Folder skills and frontmatter.** A skill is the whole folder: `SKILL.md` plus optional `references/`,
`scripts/` and `assets/` (`SKILL_SUPPORT_DIRS` in `_engine/skill.ts`) that the body points into and the
model loads on demand. `_engine/skill-support-files.ts` is the one reader / writer for them, shared by the
bundled, operator and phase sources, the phase catalog and the provider install path: UTF-8 regular files
only, dotfiles and symlinks skipped, paths re-validated before every write, size and file-count caps. The
adapter writes support files first and `SKILL.md` last, through the atomic `WriteFile` seam, so a
`SKILL.md` on disk means a complete folder. `scripts/build-assets.ts` ships the same allowlist into
`dist/skills/<name>/`. Frontmatter is read by a real YAML parser (the `yaml` package,
`_engine/frontmatter.ts`'s `parseYamlFrontmatter`): folded / literal scalars, nested maps and lists work,
duplicate keys and syntax errors are rejected. `SkillFrontmatterSchema` is a loose object — `name`,
`description`, `license`, `compatibility` and `allowed-tools` are typed; every other key (`metadata`,
provider keys) passes through into `extraFrontmatter` and is re-emitted in the installed `SKILL.md`.
Agent-definition parsing reuses the flat string projection `parseSimpleYaml`.

## Agent definitions subsystem (`integration/ai/agents/`)

An `AgentDefinition` (`_engine/agent-definition.ts`) is a named sub-agent persona — Markdown body + YAML
frontmatter (`name`, `description`, optional `model` / `effort`) — an AI session can delegate to. Unlike
skills, definitions are not flow-scoped: every source's `list()` returns its full set unconditionally.

| Source     | Folder                            | Scope                                                                                                                                                               |
| ---------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bundled`  | `integration/ai/agents/bundled/`  | Committed `ralphctl-*` definitions (`_engine/registry.ts`'s `BUNDLED_AGENT_DEFINITIONS`: `ralphctl-generator`, `ralphctl-evaluator`)                                |
| `operator` | `integration/ai/agents/operator/` | Global drop-ins under `<appRoot>/agents/<name>.md` — one flat directory, no per-provider subfolder (the body is provider-agnostic; only rendering/placement varies) |

`composeAgentDefinitionSources(bundled, operator)` (`_engine/compose-agent-definition-sources.ts`) merges
the two into one `AgentDefinitionSource`, later-source-wins on a name collision — an operator definition
overrides a bundled one of the same name. There is no enumerable "project" source: a project-authored file
already lives where the provider's CLI looks for it, so project-wins precedence is realised one layer down,
in the adapter's install step (below). `parseAgentDefinition` (`_engine/parse-agent-definition.ts`) shares
`splitFrontmatter` / `parseSimpleYaml` (`skills/_engine/frontmatter.ts`) with `SKILL.md` parsing, and
assert the frontmatter `name` matches the source file's base name.

Five per-provider renderers (`_engine/render-{claude,copilot,codex,opencode,grok}-agent.ts`) turn one canonical
`AgentDefinition` into a `RenderedAgentFile` (`relPath` + `content`) in that provider's native sub-agent
format:

| Provider | Renderer              | Native file                               | Notes                                                                                                                                                                                          |
| -------- | --------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude   | `renderClaudeAgent`   | `.claude/agents/ralphctl-<name>.md`       | YAML frontmatter (`name`, `description`, `model?`, `effort?`) + Markdown body                                                                                                                  |
| Copilot  | `renderCopilotAgent`  | `.github/agents/ralphctl-<name>.agent.md` | Same frontmatter shape minus `effort`; rejects a body over `COPILOT_AGENT_MAX_BODY_CHARS` (30000 chars) with a `StorageError` rather than writing a file Copilot would refuse to load          |
| Codex    | `renderCodexAgent`    | `.codex/agents/ralphctl-<name>.toml`      | TOML (`name`, `description`, `developer_instructions`, optional `model` / `model_reasoning_effort`)                                                                                            |
| OpenCode | `renderOpencodeAgent` | `.opencode/agents/ralphctl-<name>.md`     | YAML frontmatter (`description`, `mode: subagent`, `model?`) + Markdown body; no `name` key (OpenCode derives it from the filename); `effort` dropped (spelled `--variant` at invocation time) |
| Grok     | `renderGrokAgent`     | `.grok/agents/ralphctl-<name>.md`         | YAML frontmatter (`name`, `description`, `model?`) + Markdown body; Claude-only keys (`permissionMode`, `effort`, `tools`) are not emitted                                                     |

`namespacedAgentFileBase` (`_engine/agent-definition.ts`) applies the `ralphctl-` prefix idempotently so a
bundled/operator name (already namespaced by its source) is never doubled.

`createFilesystemAgentDefinitionAdapter` (`_engine/filesystem-agent-definition-adapter.ts`) is the one
`AgentDefinitionAdapter` implementation shared by all five providers — `claude/adapter.ts`,
`copilot/adapter.ts`, `codex/adapter.ts`, `opencode/adapter.ts`, `grok/adapter.ts` each just supply `parentDir` + `renderer` +
convention text,
selected at composition time by `adapter-factory.ts`'s `createAgentDefinitionAdapter` — mirroring
`createFilesystemSkillsAdapter`. Install is idempotent and **project-definitions-win**: a destination path
that already exists is left untouched. A manifest-tracked `uninstall` removes only the files a matching
`install` wrote, then tidies empty parent directories. A wildcard `ralphctl-*` line is appended to
`.git/info/exclude` on first install so ralphctl-owned agent files stay out of `git status`, exactly as
skills do.

`checkAgentDefinitionQuality` (`_engine/agent-definition-quality.ts`) is a pure, I/O-free scanner over three
rules (Q1 body under 40 words, Q2 no headings/list structure, Q3 an evaluator-role definition never
mentions verification vocabulary) — advisory only. `warnIfVague` runs it against every operator-authored
definition at load time and logs a warning per concern; a vague definition is still returned for install.

The implement flow is the only current consumer: `settings.ai.implement.agents.{generator,evaluator}`
optionally binds one composed-catalog definition per role (see `AI-SETTINGS.md § Agent-definition role
binding` for the settings shape and model/effort precedence); `resolveImplementAgentBindings`
(`application/ui/shared/launch/implement-agent-bindings.ts`) resolves the binding, installs/uninstalls the
definition around the per-task subchain (`installAgentDefinitionsLeaf` / `uninstallAgentDefinitionsLeaf` in
`application/flows/_shared/agents/`), and splices a short "bound sub-agent" announcement into the
generator/evaluator prompt's `{{AGENT_DEFINITION_SECTION}}`.

## Repository interfaces (`src/domain/repository/`)

Per-aggregate. Each composite repository declares the full CRUD surface but business code does not import it
directly — use cases depend on **slim sub-ports** under `domain/repository/_base/` so the dependency surface of
each use case is legible:

```ts
// domain/repository/_base/
interface FindById<Id, Entity> { findById(id: Id): Promise<Result<Entity | null, …>>; }
interface Save<Entity>         { save(entity: Entity): Promise<Result<void, …>>; }
interface Remove<Id>           { remove(id: Id): Promise<Result<void, …>>; }
// ...
```

A use case declares `Deps = { sprints: FindById<SprintId, Sprint> & Save<Sprint> }` and the composition root wires
the composite `SprintRepository` (which already satisfies both sub-interfaces) as that prop. ESLint blocks
business code from importing composite `*Repository` types.

Aggregate-specific capabilities sit beside their composite: `task/update-task.ts` and `sprint/update-sprint.ts`
(`update(id, mutate)`, a read-modify-write locked per sprint, for writers that hold a sprint across a long session).

Sibling-isolation: each aggregate's repository folder (`sprint/`, `task/`, `project/`, `settings/`) is independent;
shared abstractions live under `_base/`.

## Composition root

```
application/bootstrap/
├── wire.ts                ← createAppDeps via wire(opts: WireOptions): AppDeps
├── storage-paths.ts       ← resolveStoragePaths() + storagePathsFromRoot(absPath);
│                            StoragePaths carries appRoot / dataRoot / configRoot / stateRoot /
│                            locksRoot / runsRoot / memoryRoot / operatorSkillsRoot
├── bootstrap-app.ts       ← bootstrapApp({ providerSpawn? }): shared CLI/TUI pre-flight + wire()
├── provider-factory.ts    ← createAiProvider({ harnessConfig, eventBus, spawn? } & ({ flow, ai } | { row }))
├── interactive-provider-factory.ts
└── legacy-layout-detector.ts  ← v0.6.x layout detector (RALPHCTL_SKIP_LEGACY_CHECK bypass)
```

(Default settings live in `src/business/settings/defaults.ts`; `IterationConfig` is declared in
`src/application/chain/run/iteration-config.ts`.)

`wire(opts)` returns the `AppDeps` graph — every concrete adapter, in one pure object. Tests construct one from
a tmpdir via `storagePathsFromRoot(tmpDir)` so no test ever touches `~/.ralphctl/`. Production resolves real
paths via `resolveStoragePaths()` and calls `wire()` with them.

`AppDeps` is the type the typechecker uses to prove "every port the app needs is actually wired" at the bootstrap
boundary. Each flow declares its own slim `<Flow>Deps` interface that's a subset of `AppDeps` — reading a flow
factory's signature tells you exactly which ports the workflow depends on.

`AppDeps.eventBus` is a single in-memory bus per `wire()` call. Bus state isolates between concurrent app
instances. Adapters publish structured `AppEvent`s:

```ts
ChainStarted |
  ChainStepStarted |
  ChainStepCompleted |
  ChainStepFailed |
  ChainCompleted |
  ChainFailed |
  ChainAborted |
  TaskAttemptStarted |
  TaskAttemptEvaluated |
  TaskRoundStarted |
  FeedbackRoundApplied |
  TokenUsageEvent |
  BannerShowEvent |
  BannerClearEvent |
  MemoryPressureEvent |
  ChainLogDegradedEvent |
  HarnessSignalEvent |
  AiSignalEvent |
  ModelEscalatedEvent |
  TaskBlockedEvent |
  LogEvent;
```

TUI panels subscribe for the live signal stream. The optional `<sprintDir>/events.ndjson` sink
(`integration/observability/sinks/file-log-sink.ts`) also subscribes when `RALPHCTL_DEBUG_TRACE=1` is set —
no-op factory otherwise. The same bus is the fan-out point for any future telemetry adapter. (`progress.md`
is not bus-driven — the `progress-journal` leaf appends to it directly from per-attempt ctx state.)

`AppDeps.logger` is created via `createEventBusLogger({ eventBus, clock: IsoTimestamp.now })` — every
`logger.info(...)` publishes a `LogEvent` AppEvent. Console sinks, file appenders, and TUI tail panels all
subscribe to the same stream.

## Flow registry (`src/application/registry.ts`)

> Visual: [diagrams/01-flow-lifecycle.md](./diagrams/01-flow-lifecycle.md)

The single source of truth for "what flows exist". Each entry is a `FlowEntry` carrying a `FlowManifest`:

```ts
interface FlowManifest {
  readonly id: string; // stable kebab-case identifier
  readonly title: string; // shown in TUI menu / CLI help
  readonly description: string;
  readonly triggers: FlowTriggers; // pre-launch readiness predicates
}
```

`FlowTriggers` declares the conjunction of conditions that gate a flow: `requiresProject`,
`currentSprintStatus` (optionally paired with a flow-owned `currentSprintStatusHint` sentence),
`minPendingTickets`, `minApprovedTickets`, `minResumableTasks`. Empty triggers means "always available". The
TUI evaluates triggers against the current session state (`evaluateTriggers` in `registry-triggers.ts`) to
enable / disable menu entries; the disabled hint is the manifest's own `currentSprintStatusHint` when the
flow declares one, falling back to a generated sentence naming the allowed statuses otherwise.

Concrete flow factories live next to the manifest in each flow folder (`src/application/flows/<flow>/`) and
are imported by the launcher (`application/ui/shared/launch/<flow>.ts`) or the CLI command
(`application/ui/cli/commands/<flow>.ts`).

### Flows and their nature

| Flow id               | Shape    | CLI command                   | Notes                                                                                                    |
| --------------------- | -------- | ----------------------------- | -------------------------------------------------------------------------------------------------------- |
| `create-sprint`       | chain    | no                            | Interactive prompts; TUI only                                                                            |
| `refine`              | chain    | no                            | Hands the terminal to the AI CLI; TUI only                                                               |
| `plan`                | chain    | no                            | Interactive AI handoff; TUI only                                                                         |
| `ideate`              | chain    | no                            | Interactive AI handoff; TUI only                                                                         |
| `readiness`           | chain    | no                            | Multi-step with confirm gates; TUI only                                                                  |
| `detect-scripts`      | chain    | no                            | Setup/verify script discovery; TUI only                                                                  |
| `detect-skills`       | chain    | no                            | Skill discovery; TUI only                                                                                |
| `implement`           | chain    | no                            | Genuinely needs the chain (gen-eval + retry)                                                             |
| `review`              | chain    | no                            | Apply-feedback loop; TUI only                                                                            |
| `close-sprint`        | use-case | yes (`sprint close`)          | review → done transition; confirms first (never refuses) when a task is still `blocked`                  |
| `export-context`      | use-case | yes                           | Render harness-context markdown                                                                          |
| `export-requirements` | use-case | yes                           | Render approved-ticket requirements markdown                                                             |
| `create-pr`           | use-case | yes                           | Open PR via `gh` / `glab`, persist URL on execution                                                      |
| `doctor`              | use-case | yes                           | Environment health check                                                                                 |
| `settings`            | use-case | yes (`settings show` / `set`) | Per-key read/write                                                                                       |
| `remove-ticket`       | use-case | yes (`ticket remove`)         | Routes via `sprint-detail` view when launched from Flows                                                 |
| `add-ticket`          | use-case | yes (`ticket add`)            | TUI Flows menu (draft sprints) + `a` shortcut (Home / sprint detail); backs `ralphctl ticket add`        |
| `housekeeping`        | use-case | no                            | `AppDeps.housekeeping`: dry-run scan (orphans, stale done sprints, stale runs) + re-verifying purge      |
| `delete-project`      | use-case | no                            | `AppDeps.projectRemoval`: preview + remove; opt-in cascade deletes sprints and memory before the project |
| —                     | CLI-only | `ticket publish`              | Create or comment on the tracker for one ticket; sprint-detail `p` asks first; the CLI does not          |
| —                     | CLI-only | `runs list` / `runs prune`    | Inspect and prune per-run forensic artifacts                                                             |
| —                     | CLI-only | `sprint reopen`               | The one exit from `done`: reopens to `review` (idempotent) so a task blocked at close is reachable again |

CLI surface is deliberately smaller than v0.6.x — the interactive chains stay TUI-only by design. Run
`ralphctl <command> --help` for flag-level detail on the CLI commands.

## Validation strategy

- **Value objects** (`src/domain/value/`) — branded types with smart constructors that return `Result<T, E>`.
  Instances are always valid. Examples: `SprintId`, `TaskId`, `TicketId`, `ProjectId`, `Slug`, `AbsolutePath`,
  `IsoTimestamp`. Zod is used inside the smart constructor where a format check helps; otherwise plain runtime
  predicates.
- **Entities** (`src/domain/entity/`) — trust their own invariants. No Zod inside `Sprint`, `Project`, `Task`,
  `Ticket`, `Repository`. Mutators return new instances; entities are structurally immutable.
- **Serialization boundary** — Zod schemas in `src/integration/persistence/<aggregate>/<aggregate>.schema.ts`
  validate JSON when reading/writing files. Round-trip type safety; on-disk corruption surfaces as a typed
  `ParseError`.
- **Settings boundary** — `src/domain/entity/settings.ts` declares the `SettingsSchema` Zod object; the
  persistence adapter reuses it for round-trip parsing. A malformed file surfaces as `ParseError`, not a
  half-decoded record. The schema carries `schemaVersion` for forward-migration when the on-disk shape changes.
- **External input boundary** — Zod for AI output parsing (`signals.json`, planning output).

## Result types

`Result<T, E>` comes from `typescript-result`, but every consumer imports from
`src/domain/result.ts` — the canonical re-export point. The underlying library may only be imported by that one
file; ESLint enforces it.

Use cases return `Result<T, DomainError>`. Throws are reserved for programmer errors (e.g. ctx-shape violations
inside a leaf `input` / `output` projection). Persistence-layer functions may throw domain errors at the bottom
of the stack — the leaf or use-case wrapping them catches and converts to `Result`.

## Storage layout

```
~/.ralphctl/                      ← override with RALPHCTL_HOME
├── config/
│   └── settings.json                ← user-configurable settings (per-flow models, provider, log level, …)
├── skills/                          ← operatorSkillsRoot; operator-authored, not created by
│   │                                    ensureStorageRoots; a missing dir = no skills of that kind
│   ├── claude/<name>/SKILL.md          per-provider operator drop-ins (operator/source.ts)
│   ├── copilot/<name>/SKILL.md
│   ├── codex/<name>/SKILL.md
│   ├── refine/<name>/SKILL.md          per-flow opt-in folders (phase/source.ts) — provider-agnostic;
│   ├── plan/<name>/SKILL.md              the Skills-catalog view's copy-on-enable target; kebab dir
│   ├── implement/<name>/SKILL.md         names via PHASE_FLOW_DIR (createPr → create-pr); a copy
│   ├── readiness/<name>/SKILL.md         carries a `.provenance.json` sidecar when catalog-managed
│   ├── ideate/<name>/SKILL.md
│   └── create-pr/<name>/SKILL.md
├── data/
│   ├── .ralphctl-data-version.json  ← version stamp written after auto-migration; compared on launch to detect pending migrations
│   ├── projects/
│   │   └── <project-id>--<slug>.json
│   ├── memory/
│   │   └── <project-id>--<slug>/
│   │       ├── learnings.ndjson     ← append-only per-attempt learning ledger (procedural memory); each LearningRecord carries { v, id, text, context?, appliesTo?, repo, repoName, taskKind, sprintId, taskId, timestamp, promotedAt }
│   │       └── learnings.md         ← human-readable mirror of learnings.ndjson; regenerated on every append/promote; best-effort (ndjson is authoritative)
│   └── sprints/
│       └── <sprint-id>--<slug>/
│           ├── sprint.json          ← planning: tickets, requirements, status, project ref
│           ├── execution.json       ← runtime audit: branch, PR URL, structured setup-run history
│           ├── tasks.json           ← task list with status, attempts, evaluations
│           ├── events.ndjson        ← optional EventBus trace, only when RALPHCTL_DEBUG_TRACE=1
│           ├── progress.md          ← append-only journal; one section appended per settled attempt
│           ├── refinement/<ticket-slug>/  ← per-ticket sandbox for refine AI session
│           │   ├── prompt.md
│           │   └── requirements.md  ← AI writes; harness reads back
│           ├── plan/<run-slug>/           ← sandbox for plan AI session
│           │   ├── prompt.md
│           │   └── signals.json
│           ├── ideate/                    ← sandbox for ideate AI session
│           ├── implement/<task-id>/       ← per-task sandbox
│           │   ├── prompt.md
│           │   ├── reproduce/artifact.json       ← saved reproduction (bugfix tasks only); a relaunch with
│           │   │                                    quarantined work adopts this instead of re-spawning
│           │   └── rounds/<N>/                   ← done-criteria.md was removed; criteria live on Task.verificationCriteria and in each round prompt.md
│           │       ├── outcome.md              ← settle-attempt verdict (written after settlement)
│           │       ├── generator/
│           │       │   ├── prompt.md           ← rendered generator prompt (written before spawn)
│           │       │   ├── signals.json
│           │       │   ├── role-meta.json      ← provider / model / cwd of the spawn (crash-resume match key)
│           │       │   └── session-id.txt      ← written as soon as the stream yields the id
│           │       └── evaluator/
│           │           ├── prompt.md           ← rendered evaluator prompt (written before spawn)
│           │           ├── signals.json
│           │           └── session-id.txt
│           ├── feedback.md            ← human review feedback input (read by the review flow)
│           ├── distill/               ← learning-distill AI session sandbox (opt-in at close)
│           ├── review/                ← apply-feedback per-round forensics
│           ├── logs/setup/<repository-id>.log            ← full setup-script stdout/stderr per repo
│           └── logs/verify/<task-id>/{pre,post}-attempt-<N>.log  ← full verify-script stdout/stderr per task per attempt
└── state/
    ├── runs/
    │   └── <run-id>.json            ← live-run record (owner pid, spawned process groups, session ids); deleted when the run settles, so a leftover one marks an interrupted run
    └── locks/
        └── repo-<worktree-hash>.lock/ ← cross-process advisory lock directory (one per sprint, keyed by sha1 of the sprint dir path — implement and review share the same key); holds owner.json (pid, host, purpose)
```

Path resolution lives in `src/application/bootstrap/storage-paths.ts` (`resolveStoragePaths`,
`storagePathsFromRoot`, `ensureStorageRoots`). On-disk path helpers for the sprint subtree live in
`src/integration/persistence/storage.ts`. This tree is canonical — the abbreviated `<sprintDir>/`
subtree in [diagrams/02-sprint-lifecycle.md § On-disk shape](./diagrams/02-sprint-lifecycle.md#on-disk-shape)
mirrors it and should stay in sync.

The `RALPHCTL_HOME` env var, when set to an absolute path, replaces the entire `<home>/.ralphctl` prefix.
A value still carrying an unexpanded `${VAR}` or `$(cmd)` is refused at boot rather than created as a
literal directory; a bare `$name` is a legal directory name and passes. Used by integration tests that spawn real subprocesses, and by users who want a non-default data location.

## Data Models

> Visuals: [diagrams/02-sprint-lifecycle.md](./diagrams/02-sprint-lifecycle.md) ·
> [diagrams/03-task-lifecycle.md](./diagrams/03-task-lifecycle.md)

Canonical entity shapes live in `src/domain/entity/<name>.ts` — immutable interfaces with `Result`-returning
smart constructors. Read the source for the field list; this section names each aggregate's identity, lifecycle,
and the non-obvious mutators.

- **`Project`** (`project.ts`) — identified by `ProjectId`; carries an array of `Repository` value objects (each
  with optional `setupScript`, `verifyScript`, `verifyTimeout`, `verifyGates` (`VerifyGate[]` — per-module
  `{ pathPrefix, command, timeoutMs? }` gates proposed by `detect-scripts`; wins over `verifyScript` when
  present and non-empty), `setupSkill`, `verifySkill`, and `suggestedSkills` — names persisted by
  `offerSkillSuggestionsLeaf` in the readiness flow).
- **`Sprint`** (`sprint.ts`) — identified by `SprintId`; lifecycle `draft → planned → active → review → done`,
  plus one deliberate reopen out of the otherwise-terminal `done` state, `done → review`. Carries
  `projectId` and nested `Ticket[]`. It holds **no** repo list — which repo a unit of work targets rides on
  `Task.repositoryId`, resolved against `project.repositories`. Mutators: `addTicket`, `replaceTicket`,
  `removeTicket`, `planSprint(draft → planned)`, `activateSprint`, `transitionSprintToReview`,
  `transitionSprintToDone`, `revertSprintToActive` (review → active, used by task unblock), and
  `reopenDoneSprint` (done → review — used by `reopenDoneSprintUseCase`, the CLI's `sprint reopen <id>`,
  and by `unblockTaskUseCase` itself when unblocking a task on a closed sprint, which then chains straight
  into `revertSprintToActive` so there is only ever one review → active step to keep in sync). Both reopen
  hops enforce the same single-active-per-project invariant `activateSprint` already enforced — only one
  sprint per project may sit in `active` or `review` at a time, since both hold the sprint branch checked
  out — via the shared `assertNoActivePeer` (`business/_shared/assert-no-active-peer.ts` — it sits under
  `_shared/` rather than `sprint/` because the third caller is `unblockTaskUseCase`, and the
  sibling-business fence keeps `business/task` out of `business/sprint`).
- **`SprintExecution`** (`sprint-execution.ts`) — identified by the parent `SprintId`; carries `branch`,
  `pullRequestUrl`, `setupRanAt` (array of `SetupRun` — one structured entry per repo per chain run,
  outcome: `success` / `failed` / `spawn-error` / `skipped`). A `success` row whose post-setup check
  settled also carries optional `tree: SetupTreeRecord` — the check's outcome (`unchanged` / `kept` /
  `stashed` / `reset`) plus the repo-relative paths the operator has now seen, introduced-first and
  collapsed into covering directory entries (never cut) past `SETUP_TREE_SEEN_PATHS_MAX` (200), truncated
  only when even that doesn't fit. Parsed tolerantly (`.optional().catch(undefined)`, no
  `schemaVersion` bump): a record this version can't read is dropped, which only costs the next launch one
  extra setup run. Separate from `Sprint` so runtime-mutating fields don't collide with planning writes.
- **`Ticket`** (nested inside `Sprint`) — identified by `TicketId`; `status: pending → approved` flipped by the
  refine flow, which also fills the `requirements` body that `ApprovedTicket` requires.
- **`Task`** (`task.ts`) — identified by `TaskId`; status `todo | in_progress | done | blocked`; references
  `Sprint` via `ticketId` and DAG edges via `dependsOn` (array of `TaskId`; the planner emits them as
  `blockedBy` and `parseTaskList` resolves them onto `dependsOn`). Carries an `attempts[]` history — each
  `Attempt` has `evaluation`, `verification`, `attribution` (`clean` / `regressed` / `baseline-broken` /
  `fixed-baseline` from pre/post verify-script comparison, gate by gate, with each gate's outcome in the optional
  `VerifyRun.gates`; a post gate that failed then passed one confirm re-run attributes `clean` and stamps
  `VerifyRun.flakyFailure`), optional `abortCause` (`AbortCause` discriminated union), optional `recovering` (a
  `RecoveryContext` — resume-from-aborted metadata), and optional `priorWork` (`PriorWorkOutcome` — what
  `restore-blocked-diff` did with the quarantined diff: `restored` / `kept-by-choice` / `not-restored` with a
  reason), plus an optional `commitRejection` (what a refusing commit hook printed). `BlockedTask` adds a
  structural `blockKind: 'upstream' | 'own'` discriminant — `'upstream'` when the `dependency-gate` parked the task
  because a prerequisite was not `done`; `'own'` for evaluator / verify / budget failures. New code reads
  `isUpstreamBlocked(task)` (checks `blockKind`) — never the `blockedReason` string prefix. Legacy `tasks.json`
  entries without `blockKind` are migrated at read time. `BlockedTask` also carries optional `blockCause` (a closed
  enum — `upstream-dependency` / `generator-self-block` / `pre-verify-red` / `post-verify-regression` /
  `commit-rejected` / `fold-conflict` / `worktree-setup-failure` / `operator-cancelled` / `budget-exhausted` /
  `unknown`), refining `blockKind` with WHAT specifically happened, and `faultSide` (`model` / `harness` /
  `environment` / `grader` / `unknown`), saying WHO owns the repair. Both are optional and, when a producer doesn't
  stamp them explicitly, inferred at read time — `classifyBlock` (`task-lifecycle.ts`) pattern-matches the reason
  text, preferring definitive crash forensics (`Attempt.abortCause`) over a text guess where available. A generator
  self-block additionally carries its own structured triage lifted verbatim off the `task-blocked` signal:
  `blockerClass` (`TaskBlockerClass` — `missing-information` / `ambiguous-request` / `contradictory-information`,
  `domain/signal.ts`), `question`, and `whatUnblocksMe` — all three absent for every non-self-block path and for a
  self-block whose signal omitted them. Optional `extraDimensions` is the planner's per-task grading rubric beyond
  the five floor dimensions (Correctness / Completeness / Safety / Consistency / Robustness — single-sourced from
  `src/integration/ai/evaluation/_engine/floor-dimensions.ts`). Optional `maxAttempts` overrides the global cap.
  Optional `escalatedFromModel` / `escalatedToModel` are stamped on first plateau-escalation; optional
  `escalatedToEffort` stamps a same-model effort-rung bump (generator), and `escalatedToEvaluatorEffort` stamps the
  evaluator's own lockstep effort bump — both independent of `escalatedToModel` since neither changes the model.
  Optional `retiredAttempts` (`RetiredRun[]`) archives every prior block → unblock cycle: `unblockTask` (a
  clean-restart reset, distinct from `resetTaskToTodo`'s crash-recovery resume) moves the `attempts`,
  `criteriaVerdicts`, and escalation stamps it clears off the live fields into one archived entry here instead of
  discarding them, so `foldOutcomeStats` (`business/runs/outcome-stats.ts`) keeps counting a retired run's attempts
  after the reset. A cascade-cleared dependent with nothing of its own archives nothing. Optional `quarantinedDiff`
  (`QuarantinedDiff`: `stashMessage`, `entry` (the stash commit id, absent in older files), measured `stat`, `entries`,
  and the operator's `nextAttempt` of `continue` / `fresh` with `decidedAt`) is the structured pointer to the task's
  rejected diff in git stash — written by `recordQuarantineUseCase`, decided by `unblockTaskUseCase`, read by
  `restore-blocked-diff`, and cleared once a restore consumes the entry. It survives the unblock clean restart;
  `blockedReason` no longer carries the stash line. Pure rules over it live in `domain/entity/task-prior-work.ts`.
- **`TaskEpisode`** (`src/domain/entity/task-episode.ts`) — an in-memory value type (no
  on-disk persistence in this release) capturing the outcome of one settled task: `taskId`, `sprintId`,
  `goal`, `outcome` (`success | partial | blocked | abandoned`), `keyLearnings`, `timestamp`. Derived
  in-memory from settled siblings by `composeTaskEpisodes` (`business/task/`) and rendered to a compact
  markdown bullet list by `summariseEpisodes`; the result populates `{{PRIOR_EPISODES}}` in the
  implement prompt so a later task can orient on what an earlier sprint task solved or got blocked on.
  Cross-sprint persistence is explicitly future work.
- **`Settings`** — declared by `SettingsSchema` in `domain/entity/settings.ts`. Top-level fields:
  `schemaVersion` (currently `2`), `ai`,
  `harness: { maxTurns, maxAttempts, rateLimitRetries, plateauThreshold, escalateOnPlateau, escalationMap, skipPreVerifyOnFreshSetup, bestOfNCandidates? }`,
  `logging: { level }`, `concurrency: { maxParallelTasks }`, `ui: { notifications: { enabled } }`.
  `ai` is a flat per-flow record: an optional global
  `ai.effort` plus one row per flow — `ai.{refine, plan, readiness, ideate, createPr}`, each
  `{ provider, model, effort? }`, and `ai.implement`, a nested `{ generator, evaluator }` pair
  where each role is its own `{ provider, model, effort? }` row. `provider` is one of
  `'claude-code' | 'github-copilot' | 'openai-codex' | 'opencode' | 'xai-grok'`. Optional `ai.skills` is the durable
  per-flow skill opt-out map (`Partial<Record<FlowId, { disabled: readonly string[] }>>`) — see
  `AI-SETTINGS.md` § skill opt-out and § Skills subsystem above. `harness.bestOfNCandidates`
  (default `2` — grants one best-of-N candidate-sampling attempt at the top of the plateau escalation
  ladder; `0` disables — the five `*-economic` presets pin it to opt out) — see `PERFORMANCE.md`
  § Escalation on plateau.

## Harness Signals

Discriminated union declared at `src/domain/signal.ts`. Every AI-spawning leaf carries a
per-leaf `AiOutputContract` (`src/application/flows/<flow>/leaves/<leaf>.contract.ts`)
composed from Zod schemas under `src/integration/ai/contract/_engine/signals/<kind>/`. Adding
a signal kind = adding one schema file + updating the contracts that accept it.

On disk the AI writes one file per spawn: `<outputDir>/signals.json` with a `{ schemaVersion,
signals: [...] }` envelope. The harness reads + Zod-validates post-spawn via
`validateSignalsFile`, then renders operator-readable sidecars (`commit-message.txt`,
`evaluation.md`, `setup-skill.md`, ...) from the validated signals. Each contract carries a
`migrations[v]` chain so in-flight sprints written with an older shape upgrade transparently.

| Signal                                                   | Consumed by                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EvaluationSignal`                                       | Per-round critique persisted on the `Task.attempts[]` history                                                                                                                                                                                                                                                                                                                                                                                                 |
| `TaskCompleteSignal`                                     | Per-task subchain transitions the task to `done` (after `verifyScript` passes)                                                                                                                                                                                                                                                                                                                                                                                |
| `TaskVerifiedSignal`                                     | Use case sets `verified` on the task entity                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `TaskBlockedSignal`                                      | Use case transitions task to `blocked`; optional `blockerClass`/`question`/`whatUnblocksMe` triage persists onto the task (`Task` § Data Models) and settling publishes a `TaskBlockedEvent`                                                                                                                                                                                                                                                                  |
| `NoteSignal`                                             | Accumulated on `ctx.currentAttemptNotes` during the attempt; `progress-journal` renders the deduped list as the `### Notes` subsection of the journal entry. Also fans out as `HarnessSignalEvent` for live TUI panels (and `events.ndjson` when `RALPHCTL_DEBUG_TRACE=1`).                                                                                                                                                                                   |
| `LearningSignal`                                         | Same path → `ctx.currentAttemptLearnings` → `### Learnings` subsection. Each signal carries a required `text` (Insight) and optional `context` (when/why) / `appliesTo` (where); rendered as a bold Insight bullet with indented `Context:` / `Applies to:` sub-bullets (omitted when absent). The `LearningEntry` shape lives in `src/domain/signal.ts`; dedup via `dedupeLearnings` (`src/application/flows/implement/leaves/_shared/dedupe-learnings.ts`). |
| `ChangeSignal`                                           | Same path → `ctx.currentAttemptChanges` → `### Changes` subsection.                                                                                                                                                                                                                                                                                                                                                                                           |
| `DecisionSignal`                                         | Same path → `ctx.currentAttemptDecisions` → `### Decisions` subsection (replaced the old `decisions-log` sink / `decisions.log` file)                                                                                                                                                                                                                                                                                                                         |
| `CommitMessageSignal`                                    | Used by `commit-task` leaf to author commit message                                                                                                                                                                                                                                                                                                                                                                                                           |
| `SetupScriptSignal`                                      | `detect-scripts` flow persists on `Repository.setupScript`                                                                                                                                                                                                                                                                                                                                                                                                    |
| `VerifyScriptSignal`                                     | `detect-scripts` flow persists on `Repository.verifyScript`                                                                                                                                                                                                                                                                                                                                                                                                   |
| `VerifyGatesSignal`                                      | `detect-scripts` flow persists per-module `{ pathPrefix, command, timeoutMs? }` gates onto `Repository.verifyGates` (additive to `VerifyScriptSignal`; emitted for monorepo proposals only — single-module repos omit the signal; gates win over `verifyScript` when present and non-empty)                                                                                                                                                                   |
| `AgentsMdProposalSignal`                                 | `readiness` flow writes the provider-native context file (CLAUDE.md / .github/copilot-instructions.md / AGENTS.md)                                                                                                                                                                                                                                                                                                                                            |
| `SetupSkillProposalSignal` / `VerifySkillProposalSignal` | `detect-skills` flow surfaces suggestions                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `SkillSuggestionsSignal`                                 | `readiness` flow — `offerSkillSuggestionsLeaf` presents a human-gated install/scaffold step per suggested skill; accepted names persist on `Repository.suggestedSkills`                                                                                                                                                                                                                                                                                       |
| `ContextCompactedSignal`                                 | TUI renders a dedented separator marker in the signal stream at the compaction boundary                                                                                                                                                                                                                                                                                                                                                                       |
| `RefinedTicketSignal`                                    | `refine` flow projects the AI-authored requirements `body` onto the `PendingTicket` entity via `refineTicketUseCase` (approval gated by an optional reviewer callback); no sidecar                                                                                                                                                                                                                                                                            |
| `TaskPlanSignal`                                         | `plan` flow projects the emitted task envelope (`tasksJson`) onto the sprint task list via `planSprintUseCase` (`parsePlanOutput` → `parseTaskList` resolves cross-references)                                                                                                                                                                                                                                                                                |
| `IdeatedTicketsSignal`                                   | `ideate` flow projects the requirements body + task envelope (`outputJson`) onto the sprint and approves the ticket via `addApprovedTicketUseCase` (`parseIdeateOutput` → `parseTaskList`)                                                                                                                                                                                                                                                                    |
| `PrContentSignal`                                        | `create-pr` flow reads the AI-authored PR `title`/`body` off ctx and prefers it over the template-derived default when threading into `gh pr create` / `glab mr create`                                                                                                                                                                                                                                                                                       |
| `ReproductionSignal`                                     | `reproduce` leaf (once per `bugfix`-classified task, before the generator's first turn) — harness re-runs `runCommand` and only accepts `testPath`/`observedFailure` when the re-run fails on its own — a pass, or a run killed on timeout or the output cap, proves nothing (`reproduced: false` + `reason` is the bounded "could not reproduce" exit — nothing to re-run); `relevantTests` and the artifact feed both generator and evaluator prompts       |
| `CandidateSelectionSignal`                               | `select-candidate` AI session inside implement's best-of-N rung (`settings.harness.bestOfNCandidates`) — pairwise-compares two candidates' structured summaries and picks a `winner` (`0` declares a tie; the judge runs twice with the order swapped)                                                                                                                                                                                                        |

EventBus events emitted by the chain runner / adapters (not parsed from AI output): `ChainStarted`,
`ChainStepStarted`, `ChainStepCompleted`, `ChainStepFailed`, `ChainCompleted`, `ChainFailed`,
`ChainAborted`, `TaskAttemptStarted`, `TaskAttemptEvaluated`, `TaskRoundStarted`,
`FeedbackRoundApplied`, `TokenUsageEvent`, `BannerShowEvent`, `BannerClearEvent`,
`MemoryPressureEvent`, `ChainLogDegradedEvent`, `HarnessSignalEvent`, `AiSignalEvent`,
`ModelEscalatedEvent`, `TaskBlockedEvent`, `LogEvent`.

## Error Classes

All domain errors extend `DomainError` (`src/domain/value/error/domain-error.ts`) and carry a machine-readable
`code` plus optional `cause`. The error class is one of the few legitimate places `class` is allowed.

| Class               | Folder                | Cause                                                                                                                                                                                  |
| ------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NotFoundError`     | `domain/value/error/` | Aggregate (project / sprint / ticket / task) not found by id                                                                                                                           |
| `ConflictError`     | `domain/value/error/` | Uniqueness or cardinality violation (e.g. duplicate slug, repo path)                                                                                                                   |
| `InvalidStateError` | `domain/value/error/` | Operation invalid for the entity's current status                                                                                                                                      |
| `ValidationError`   | `domain/value/error/` | Smart-constructor or schema validation failed (carries `field`/`path`)                                                                                                                 |
| `ParseError`        | `domain/value/error/` | JSON / output parser rejection                                                                                                                                                         |
| `StorageError`      | `domain/value/error/` | Read/write failure in the persistence layer                                                                                                                                            |
| `RateLimitError`    | `domain/value/error/` | AI process rate-limited (wraps spawn outcome)                                                                                                                                          |
| `AbortError`        | `domain/value/error/` | User-initiated cancellation; propagates through chains                                                                                                                                 |
| `ProbeError`        | `domain/value/error/` | Readiness probe rejection                                                                                                                                                              |
| `MigrationGapError` | `domain/value/error/` | On-disk schemaVersion older than expected and no migration registered                                                                                                                  |
| `ProcessCrashError` | `domain/value/error/` | Transient AI-process death (watchdog kill, spawn failure, exit before `signals.json`) — retried within `maxAttempts` rather than blocked after one attempt, unlike `InvalidStateError` |

## Exit Codes

The CLI does not centralise exit codes in a constants module. Commands set `0` on success and `1` on any
validation/execution error via `process.exitCode = 1` (`src/application/ui/cli/cli.ts`) or `process.exit(1)`
(`src/application/bootstrap/bootstrap-app.ts` and per-command actions). One exception: `report-cli-error.ts` sets
`EXIT_INTERRUPTED = 130` when the top-level catch in `cli.ts` receives an `AbortError` (Ctrl-C).

## Terminal UI Layer (`src/application/ui/`)

Stock Ink + hand-rolled inline gradient renderer (no `@inkjs/ui`, no external gradient libraries). The TUI is
the primary surface — `ralphctl` with no args mounts the full app. CLI subcommands skip the Ink mount and run
against the bootstrap directly, emitting structured logs through the console sink.

```
application/ui/
├── cli/
│   ├── cli.ts                       ← Commander program builder
│   ├── bootstrap.ts                 ← wire() + sinks setup for one-shot commands
│   └── commands/<name>.ts           ← per-command flag definitions + Result-aware action
├── shared/
│   └── launch/<flow>.ts             ← chain launcher (creates runner, tees events.ndjson)
└── tui/
    ├── runtime/                     ← session-manager, router, *-context, use-* hooks (use-event-bus,
    │                                  use-global-keys, …); alt-screen mount is launchTui → createInkHost (ui/shared/)
    ├── theme/                       ← tokens.ts (single source of visual truth)
    ├── components/                  ← ViewShell, SectionStamp, ResultCard, FieldList, Spinner, …
    ├── prompts/                     ← InkInteractivePrompt + per-kind components
    └── views/                       ← Home, Sprints, Sprint detail, Projects, Settings, Skills, Doctor,
                                       Housekeeping, Sessions, Execute, Welcome, browse/, crud/
```

The mount path enters the **alt-screen buffer** (`CSI ? 1049 h`) and hides the cursor so ralphctl takes over the
terminal like vim/htop/less. Restoration is guaranteed via explicit exit +
`process.on('exit' | 'SIGINT' | 'SIGTERM' | 'SIGHUP' | 'uncaughtException')` safety nets.

Cross-cutting TUI structure — the component inventory, hotkey tables, breakpoint values and the windowed-list
key contract are owned by [DESIGN-SYSTEM.md](./DESIGN-SYSTEM.md) (§4 Component inventory, §6 Navigation
contract) and are not restated here:

- **Centralised keyboard map** — every shortcut is declared once in `runtime/keyboard-map.ts`; the help overlay
  generates from that same table, so adding a key is one entry.
- **Persistent banner** — the banner quote stabilises at module load so navigation doesn't jitter.
- **Multi-flow nav** — several runners can be live at once; `SessionsView` lists each with status + age.
- **Schema-driven settings panel** — rows iterate the `SettingsSchema` and derive the prompt kind from the value
  type. Edits save immediately.
- **Doctor view** — calls the shared `useSystemStatus` provider's `refreshDoctor()`
  (`runtime/system-status-context.tsx`) on mount and on refresh; renders per-check rows + an aggregate card.
- **Execute view is responsive** — sidebar + tasks collapse to a single column as
  the terminal narrows. Every width decision goes through the named breakpoints in
  `theme/tokens.ts` and `resolveResponsiveLayout` — no hardcoded column literals. The step tree renders `Element.label` when present,
  truncated to its column budget.
- **Overlays snapshot on open** — `ProgressOverlay` reads `progress.md` and `EvaluationOverlay` reads
  `<sprintDir>/implement/<task-id>/<Attempt.evaluation.file>` from disk when opened; there is no live tail or
  file watcher. A stale / absent path or a pruned workspace degrades to the one-line `EvaluationLine`, never an
  error card. Both share `components/overlay-internals/use-document-scroll.ts`.
- **`WindowedList` primitive** (`components/windowed-list.tsx`) — every long, scrollable, homogeneous list mounts
  through it; the prior `CardList` and `ListView` are deleted. Its id-based cursor (`getId`) survives item
  reorder and eviction, and a view owning a list cursor passes `ViewShell suppressScrollArrows` (forwarded as
  `ScrollRegion suppressArrows`) so the page level stops double-handling `↑/↓` / `PgUp`/`PgDn`.
- **`glyphFor(signalKind)`** — shape-redundant glyphs keep every signal kind distinguishable under `NO_COLOR=1`.

## Build & Distribution

Two-stage pipeline:

1. **`tsup`** compiles the TypeScript graph to `dist/cli.mjs`.
2. **`tsx scripts/build-assets.ts`** walks `src/integration/ai/prompts/<flow>/` and
   `src/integration/ai/skills/bundled/<name>/`, copies them into `dist/prompts/` and `dist/skills/`, and writes
   `dist/manifest.json` listing every staged asset.

Template / skill loading is dual-mode:

- **Dev (`tsx`)** — reads from `src/integration/ai/{prompts,skills}/`. `FsTemplateLoader` and `bundledSkillSource`
  detect mode by probing the filesystem for a co-located `prompts/` / `skills/` dir beside the running module —
  never by artifact filename. tsup code-splitting rewrites `import.meta.url` to a hashed `cli-<hash>.mjs` chunk,
  and an earlier filename check (`import.meta.url.endsWith('/cli.mjs')`) missed that chunk and shipped a bundle
  that silently served empty prompts in 0.15.0; fixed in 0.15.1 (`resolveTemplatesDir` / `resolveBundledRoot`).
- **Bundled (`dist/cli.mjs`)** — reads from `dist/{prompts,skills}/`. `integration/system/bundle-integrity.ts`
  runs once at startup (bundle mode only, same filesystem-probe detection against `dist/manifest.json`) and
  existence-checks every asset the manifest names plus a `packageVersion` cross-check, so a partial install
  fails fast at boot with a "reinstall ralphctl" hint instead of surfacing a generic `StorageError` the first
  time a flow touches a missing template.

CI smoke-tests `node dist/cli.mjs --version` from arbitrary cwd plus a real `npm install` from the packed tarball.

## Future Work

- **Real-provider e2e** — every Claude / Copilot / Codex / OpenCode provider test uses a fake `spawn`. Vendor
  JSON-shape drift will surface here first. Same gap as v0.6.x; deferred.
- **Cross-provider escalation** — plateau escalation today stays within a provider (e.g. Sonnet → Opus);
  switching providers mid-task carries auth/context/tool hazards and is deferred.
- **Learning-ledger retrieval / embeddings** — the distill step reads the full ledger (no retrieval engine).
  A vector index would let the ledger scale to multi-sprint histories.
