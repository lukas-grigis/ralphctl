import type { InProgressTask } from '@src/domain/entity/task.ts';
import type { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { lastSettledAttempt } from '@src/application/flows/implement/leaves/_shared/verify-run-summary.ts';
import type { LogTailReader } from '@src/business/io/log-tail-reader.ts';
import { rejectedDiffPatchPath } from '@src/application/flows/implement/leaves/verify-log.ts';

/**
 * Tells a retry where the edits of a crashed attempt went: they are out of the tree, unreviewed, with
 * a copy saved as a patch. `''` when the previous attempt did not crash or saved no patch.
 *
 * Belongs with the prior-attempt summaries, not in `<retry_feedback>`: that block announces a failed
 * verify, and a crash can leave verify green. When verify did fail, that block already names the patch.
 */
export const composeCrashedAttemptNote = async (
  reader: LogTailReader,
  sprintDir: AbsolutePath,
  task: InProgressTask
): Promise<string> => {
  const prior = lastSettledAttempt(task);
  if (prior?.warning?.kind !== 'crashed') return '';
  const patchPath = rejectedDiffPatchPath(sprintDir, task, prior.n);
  // The reader resolves a missing file to `undefined`, so a 1-byte read is the existence probe.
  if (!patchPath.ok || (await reader(patchPath.value, 1)) === undefined) return '';
  const path = String(patchPath.value);
  return `Attempt ${String(prior.n)} was cut off when its process died. At the start of this attempt the harness set aside its uncommitted changes, so they were not in the working tree. A copy is saved as a patch at \`${path}\`. Nobody reviewed it and it may stop halfway through a change. If you have not applied it yet, read it and check it against the contract before applying it (\`git apply "${path}"\`), or ignore it and carry on from the current tree.`;
};
