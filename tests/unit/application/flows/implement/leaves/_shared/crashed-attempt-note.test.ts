import { describe, expect, it } from 'vitest';
import { composeCrashedAttemptNote } from '@src/application/flows/implement/leaves/_shared/crashed-attempt-note.ts';
import type { AttemptWarning } from '@src/domain/entity/attempt.ts';
import type { InProgressTask } from '@src/domain/entity/task.ts';
import { absolutePath, FIXED_LATER, FIXED_NOW, makeInProgressTaskWithRunningAttempt } from '@tests/fixtures/domain.ts';

const SPRINT = absolutePath('/tmp/sprint');
const CRASHED: AttemptWarning = { kind: 'crashed', detail: 'killed' };

/** A task on its second attempt, whose first one settled as failed with `warning`. */
const retryAfter = (warning: AttemptWarning): InProgressTask => ({
  ...makeInProgressTaskWithRunningAttempt(),
  attempts: [
    { n: 1, startedAt: FIXED_NOW, status: 'failed', finishedAt: FIXED_LATER, warning },
    { n: 2, startedAt: FIXED_LATER, status: 'running', finishedAt: null },
  ],
});
const patchOf = (task: InProgressTask): string => `/tmp/sprint/logs/rejected-diff/${String(task.id)}/attempt-1.patch`;
const readerOf =
  (...files: readonly string[]) =>
  async (path: unknown): Promise<string | undefined> =>
    files.includes(String(path)) ? 'd' : undefined;

describe('composeCrashedAttemptNote', () => {
  it('names the saved patch of a crashed attempt as unreviewed and optional', async () => {
    const task = retryAfter(CRASHED);
    const note = await composeCrashedAttemptNote(readerOf(patchOf(task)), SPRINT, task);
    expect(note).toContain('Attempt 1 was cut off');
    expect(note).toContain(`git apply "${patchOf(task)}"`);
    expect(note).toContain('Nobody reviewed it');
  });

  it('is empty when the crash left no patch', async () => {
    expect(await composeCrashedAttemptNote(readerOf(), SPRINT, retryAfter(CRASHED))).toBe('');
  });

  it('is empty when the previous attempt failed for another reason, even if a patch exists', async () => {
    const task = retryAfter({ kind: 'plateau', dimensions: ['safety'] });
    expect(await composeCrashedAttemptNote(readerOf(patchOf(task)), SPRINT, task)).toBe('');
  });

  it('is empty on the first attempt', async () => {
    expect(await composeCrashedAttemptNote(readerOf(), SPRINT, makeInProgressTaskWithRunningAttempt())).toBe('');
  });
});
