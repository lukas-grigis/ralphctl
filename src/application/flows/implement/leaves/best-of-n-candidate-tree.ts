import { promises as fs } from 'node:fs';
import { join, posix } from 'node:path';
import type { Result } from '@src/domain/result.ts';
import { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import type { SprintId } from '@src/domain/value/id/sprint-id.ts';
import type { TaskId } from '@src/domain/value/id/task-id.ts';
import type { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { ImplementDeps } from '@src/application/flows/implement/deps.ts';
import { gitDiffFootprint, gitUnstageAll } from '@src/integration/io/git-operations.ts';
import { gitStashPush, type StashOutcome } from '@src/integration/io/git-stash.ts';
import { withReproductionTestExcluded } from '@src/application/flows/implement/leaves/pre-task-verify-internals/verify-execution.ts';
import { computeWorkProductFingerprint } from '@src/application/flows/implement/leaves/work-product-fingerprint.ts';
import {
  type ReproductionArtifact,
  reproductionTestTampered,
} from '@src/application/flows/implement/leaves/reproduce.ts';

/**
 * The tree a best-of-N candidate runs in. The harness's reproduction test stays in it while candidates
 * come and go: it is the bar every candidate is measured against, not part of any candidate's diff.
 */

const LOG_SCOPE = 'implement.best-of-n.candidate';

/** The validated test as it stood before a candidate ran. */
export interface HeldReproduction {
  readonly testPath: string;
  readonly content: string;
  readonly artifact: ReproductionArtifact;
}

/** `undefined` when there is no reproduction, or its test is no longer the validated one. */
export const holdReproduction = async (
  cwd: AbsolutePath,
  artifact: ReproductionArtifact | undefined
): Promise<HeldReproduction | undefined> => {
  if (artifact === undefined || (await reproductionTestTampered(cwd, artifact))) return undefined;
  const content = await fs.readFile(join(String(cwd), artifact.testPath), 'utf8').catch(() => undefined);
  return content === undefined ? undefined : { testPath: artifact.testPath, content, artifact };
};

/** Undo a candidate's edit to the test, so its verify runs the real one and the next candidate finds it. */
export const putReproductionBack = async (
  deps: ImplementDeps,
  cwd: AbsolutePath,
  held: HeldReproduction | undefined,
  taskId: TaskId
): Promise<void> => {
  if (held === undefined || !(await reproductionTestTampered(cwd, held.artifact))) return;
  const log = deps.logger.named(LOG_SCOPE);
  const context = { taskId: String(taskId), testPath: held.testPath };
  const path = AbsolutePath.parse(join(String(cwd), held.testPath));
  const wrote = path.ok ? await deps.writeFile(path.value, held.content) : path;
  if (wrote.ok) log.warn('candidate changed the reproduction test — its edit was undone', context);
  else
    log.warn('could not undo a candidate’s edit to the reproduction test', { ...context, error: wrote.error.message });
};

/** The candidate's own changes: the reproduction test was in the tree before it started. */
const withoutReproduction = (changedFiles: readonly string[], held: HeldReproduction | undefined): readonly string[] =>
  held === undefined ? changedFiles : changedFiles.filter((f) => f !== posix.normalize(held.testPath));

/**
 * Capture the diff STILL sitting uncommitted in `cwd` — content hash + touched file list — for
 * the verify step and the selection cascade's dedupe key. MUST run (and `runCandidateVerify`
 * MUST also run) BEFORE `restoreBaseline` pops the diff off the tree — verify has to see
 * the candidate's actual changes, not the just-restored baseline.
 */
export const captureDiffMeta = async (
  deps: ImplementDeps,
  cwd: AbsolutePath,
  held: HeldReproduction | undefined
): Promise<{
  readonly hadDiff: boolean;
  readonly contentHash?: string;
  /** What the candidate changed. */
  readonly changedFiles: readonly string[];
  /** That plus the reproduction test, which its verify has to cover. */
  readonly verifyScope: readonly string[];
}> => {
  const contentHash = await computeWorkProductFingerprint(deps.gitRunner, cwd);
  const footprint = await gitDiffFootprint(deps.gitRunner, cwd);
  const verifyScope = footprint.ok ? footprint.value : [];
  const changedFiles = withoutReproduction(verifyScope, held);
  return {
    hadDiff: changedFiles.length > 0,
    changedFiles,
    verifyScope,
    ...(contentHash !== undefined ? { contentHash } : {}),
  };
};

/** Stash the candidate's diff and leave the reproduction test where it is. */
export const stashCandidateDiff = async (
  deps: ImplementDeps,
  cwd: AbsolutePath,
  ids: { readonly sprintId: SprintId; readonly taskId: TaskId },
  stashMessage: string,
  held: HeldReproduction | undefined
): Promise<Result<StashOutcome, StorageError>> => {
  if (held !== undefined) {
    // The one-path stash of the test would otherwise also record whatever the candidate staged.
    const unstaged = await gitUnstageAll(deps.gitRunner, cwd);
    if (!unstaged.ok) {
      deps.logger.named(LOG_SCOPE).warn('could not unstage before stashing a candidate’s diff', {
        taskId: String(ids.taskId),
        error: unstaged.error.message,
      });
    }
  }
  return withReproductionTestExcluded(deps, cwd, ids.sprintId, ids.taskId, held?.testPath, () =>
    gitStashPush(deps.gitRunner, cwd, stashMessage)
  );
};
