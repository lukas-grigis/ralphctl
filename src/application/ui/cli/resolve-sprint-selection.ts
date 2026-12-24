/** Sprint-id resolution for CLI commands — explicit argument (id, slug or id prefix) first, pinned selection second. */

import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { Result } from '@src/domain/result.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import { ValidationError } from '@src/domain/value/error/validation-error.ts';
import { SprintId } from '@src/domain/value/id/sprint-id.ts';
import type { Sprint } from '@src/domain/entity/sprint.ts';
import type { ListAll } from '@src/domain/repository/_base/list-all.ts';
import { fail, okOrFail } from '@src/application/ui/cli/report-cli-error.ts';
import { createLastSelectionStore } from '@src/integration/persistence/selection/last-selection-store.ts';

export interface ResolvedSprintId {
  readonly sprintId: SprintId;
  /** True when the id came from the pinned selection rather than an explicit argument. */
  readonly fromPin: boolean;
}

const DEFAULT_MISSING_MESSAGE =
  'no sprint specified — pass --sprint <id> or pin one with `ralphctl sprint set-current <id>`';

export interface ResolveSprintIdOptions {
  /**
   * Guidance emitted when neither an explicit id nor a pin exists. Defaults to the `--sprint <id>` phrasing; commands
   * with a positional `[id]` pass their own wording.
   */
  readonly missingMessage?: string;
}

const invalidId = (value: unknown, detail: string): ValidationError =>
  // Keep the long-established `invalid sprint id: …` stderr phrasing every command printed
  // before this helper existed — scripts (and the e2e suite) match on it.
  new ValidationError({ field: 'sprint-id', value, message: `invalid sprint id: ${detail}` });

// Ids are timestamp-prefixed, so anything shorter matches by accident on `remove` and `close`.
const MIN_PREFIX_CHARS = 8;

/** A full id, else an exact slug, else a unique id prefix. Several matches are listed, never guessed between. */
export const lookupSprintId = async (raw: string, sprints: ListAll<Sprint>): Promise<Result<SprintId, DomainError>> => {
  const parsed = SprintId.parse(raw);
  if (parsed.ok) return Result.ok(parsed.value);
  const all = await sprints.list();
  if (!all.ok) return Result.error(all.error);
  const bySlug = all.value.filter((s) => String(s.slug) === raw);
  const matches =
    bySlug.length > 0 || raw.length < MIN_PREFIX_CHARS
      ? bySlug
      : all.value.filter((s) => String(s.id).startsWith(raw.toLowerCase()));
  const [only, ...others] = matches;
  if (only !== undefined && others.length === 0) return Result.ok(only.id);
  const detail =
    only === undefined
      ? `no sprint matches '${raw}', copy one from \`ralphctl sprint list\``
      : `'${raw}' matches several sprints, use a full id: ${matches.map((s) => `${String(s.id)} (${String(s.slug)})`).join(', ')}`;
  return Result.error(invalidId(raw, detail));
};

export const resolveSprintId = async (
  raw: string | undefined,
  stateRoot: AbsolutePath,
  sprints: ListAll<Sprint>,
  opts: ResolveSprintIdOptions = {}
): Promise<Result<ResolvedSprintId, DomainError>> => {
  if (raw !== undefined) {
    const found = await lookupSprintId(raw, sprints);
    if (!found.ok) return Result.error(found.error);
    return Result.ok({ sprintId: found.value, fromPin: false });
  }
  const pinned = (await createLastSelectionStore(stateRoot).read())?.sprintId;
  if (pinned === undefined) {
    return Result.error(
      new ValidationError({
        field: 'sprint',
        value: undefined,
        message: opts.missingMessage ?? DEFAULT_MISSING_MESSAGE,
      })
    );
  }
  const parsed = SprintId.parse(String(pinned));
  if (!parsed.ok) return Result.error(invalidId(pinned, `${parsed.error.message} (from the pinned selection)`));
  return Result.ok({ sprintId: parsed.value, fromPin: true });
};

/**
 * One-line stderr notice for the fallback path — tells the user which sprint was substituted and how to override it,
 * so a stale pin never silently targets the wrong sprint.
 */
export const pinFallbackNotice = (id: SprintId): string =>
  `using current sprint ${String(id)} (from sprint set-current; pass --sprint to override)\n`;

export interface SprintOpt {
  readonly sprint?: string;
}

export const SPRINT_OPTION_FLAGS = '-s, --sprint <id>';
export const SPRINT_OPTION_DESC = 'sprint id, slug or id prefix (defaults to the current sprint)';

/** The copy-pasteable recovery command; `--sprint` is always spelled out so it works without a pin. */
export const unblockCommand = (sprintId: string, taskId: string): string =>
  `ralphctl task unblock --sprint ${sprintId} ${taskId}`;

/** CLI preamble: resolve the sprint, `fail()` on error, announce a pin fallback; `undefined` means "already reported". */
export const resolveSprintForCli = async (
  raw: string | undefined,
  stateRoot: AbsolutePath,
  sprints: ListAll<Sprint>
): Promise<SprintId | undefined> => {
  const resolved = await resolveSprintId(raw, stateRoot, sprints);
  if (!okOrFail(resolved)) return undefined;
  if (resolved.value.fromPin) process.stderr.write(pinFallbackNotice(resolved.value.sprintId));
  return resolved.value.sprintId;
};

/** Like `resolveSprintForCli` plus an entity id; the pin notice prints only once both ids are valid. */
export const resolveSprintAndIdForCli = async <T>(
  rawSprint: string | undefined,
  stateRoot: AbsolutePath,
  sprints: ListAll<Sprint>,
  rawId: string,
  parse: (
    raw: string
  ) => { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly message: string } },
  label: 'task' | 'ticket'
): Promise<{ readonly sprintId: SprintId; readonly id: T } | undefined> => {
  const resolved = await resolveSprintId(rawSprint, stateRoot, sprints);
  if (!okOrFail(resolved)) return undefined;
  const id = parse(rawId);
  if (!id.ok) {
    fail(`invalid ${label} id: ${id.error.message}`);
    return undefined;
  }
  if (resolved.value.fromPin) process.stderr.write(pinFallbackNotice(resolved.value.sprintId));
  return { sprintId: resolved.value.sprintId, id: id.value };
};
