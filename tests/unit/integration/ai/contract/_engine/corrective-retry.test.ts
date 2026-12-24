import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Result } from '@src/domain/result.ts';
import { AbsolutePath } from '@src/domain/value/absolute-path.ts';
import { AbortError } from '@src/domain/value/error/abort-error.ts';
import { ParseError } from '@src/domain/value/error/parse-error.ts';
import { RateLimitError } from '@src/domain/value/error/rate-limit-error.ts';
import { MigrationGapError } from '@src/domain/value/error/migration-gap-error.ts';
import { StorageError } from '@src/domain/value/error/storage-error.ts';
import type { DomainError } from '@src/domain/value/error/domain-error.ts';
import type { Prompt } from '@src/integration/ai/prompts/_engine/prompt-type.ts';
import { changeSignalSchema } from '@src/integration/ai/contract/_engine/signals/change/schema.ts';
import { decisionSignalSchema } from '@src/integration/ai/contract/_engine/signals/decision/schema.ts';
import type { AiOutputContract } from '@src/integration/ai/contract/_engine/types.ts';
import { validateSignalsFileWithCorrectiveRetry } from '@src/integration/ai/contract/_engine/corrective-retry.ts';
import { SIGNALS_FILE_MAX_BYTES } from '@src/integration/ai/contract/_engine/validate-signals-file.ts';
import type { ChangeSignal, DecisionSignal } from '@src/domain/signal.ts';
import { noopLogger } from '@tests/fixtures/noop-logger.ts';

const unwrapPath = (s: string): AbsolutePath => {
  const r = AbsolutePath.parse(s);
  if (!r.ok) throw new Error(`bad path: ${s}`);
  return r.value;
};

const contract: AiOutputContract<ChangeSignal | DecisionSignal> = {
  schemaVersion: 1,
  signalsSchema: z.array(z.union([changeSignalSchema, decisionSignalSchema])),
  sidecars: [],
  migrations: {},
  exampleSignals: [],
};

const VALID = JSON.stringify({
  schemaVersion: 1,
  signals: [{ type: 'change', text: 'added foo', timestamp: '2026-05-22T10:00:00.000Z' }],
});
const BAD_SHAPE = JSON.stringify({
  schemaVersion: 1,
  signals: [{ type: 'change', text: 42, timestamp: 'not-iso' }],
});

describe('validateSignalsFileWithCorrectiveRetry', () => {
  let tmp: string;
  let signalsPath: string;
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'ralphctl-corrective-'));
    signalsPath = join(tmp, 'signals.json');
  });
  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('returns immediately on a valid first parse — never re-invokes', async () => {
    writeFileSync(signalsPath, VALID);
    let calls = 0;
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'OUTPUT CONTRACT SECTION (self-contained)',
        reinvoke: async () => {
          calls += 1;
          return Result.ok(undefined);
        },
      },
      contract
    );
    expect(result.ok).toBe(true);
    expect(calls).toBe(0);
    // Cost-visibility tally: a clean first parse needed zero nudges.
    if (result.ok) {
      expect(result.value.nudgeCount).toBe(0);
      expect(result.value.signals).toHaveLength(1);
    }
  });

  it('re-invokes once with a Zod-issue corrective prompt and recovers when the retry writes valid output', async () => {
    writeFileSync(signalsPath, BAD_SHAPE);
    let correctiveSeen: string | undefined;
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'OUTPUT CONTRACT SECTION (self-contained)',
        reinvoke: async (corrective: Prompt) => {
          correctiveSeen = corrective;
          // The corrective turn fixes the file.
          writeFileSync(signalsPath, VALID);
          return Result.ok(undefined);
        },
      },
      contract
    );
    expect(result.ok).toBe(true);
    // The corrective body names the schema-mismatch error class and enumerates Zod issue paths
    // (the inner `signals` array is unwrapped before the schema parses, so the path is the array
    // index `0`, not `signals.0`).
    expect(correctiveSeen).toContain('schema validation');
    // Self-containment pin: EVERY corrective body carries the output-contract block + the
    // cold-session hedge, so a fresh spawn (no resumable id / codex stale-resume cold fallback)
    // re-reads its grounding instead of fabricating a verdict from the error text.
    expect(correctiveSeen).toContain('OUTPUT CONTRACT SECTION (self-contained)');
    expect(correctiveSeen).toContain('do NOT invent a verdict');
    expect(correctiveSeen).toMatch(/at `0`:/);
    // Cost-visibility tally: exactly one nudge fixed it.
    if (result.ok) expect(result.value.nudgeCount).toBe(1);
  });

  it('self-blocks (returns the last error) after a single nudge when correctiveRetries=1', async () => {
    writeFileSync(signalsPath, BAD_SHAPE);
    let calls = 0;
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 1,
        selfContainedContext: 'OUTPUT CONTRACT SECTION (self-contained)',
        reinvoke: async () => {
          calls += 1;
          // Retry leaves the bad file in place → re-validation fails too.
          return Result.ok(undefined);
        },
      },
      contract
    );
    expect(result.ok).toBe(false);
    expect(calls).toBe(1);
  });

  it('recovers on the SECOND nudge when the first leaves the file bad (correctiveRetries=2)', async () => {
    writeFileSync(signalsPath, BAD_SHAPE);
    const attemptsSeen: number[] = [];
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'OUTPUT CONTRACT SECTION (self-contained)',
        reinvoke: async (_corrective: Prompt, attempt: number) => {
          attemptsSeen.push(attempt);
          // The first nudge fails to fix it; the second writes valid output.
          if (attempt === 2) writeFileSync(signalsPath, VALID);
          return Result.ok(undefined);
        },
      },
      contract
    );
    expect(result.ok).toBe(true);
    expect(attemptsSeen).toEqual([1, 2]);
    // Cost-visibility tally: the SECOND nudge is the one that fixed it.
    if (result.ok) expect(result.value.nudgeCount).toBe(2);
  });

  it('exhausts all nudges (correctiveRetries=2 → 3 spawns total) then self-blocks with the last error', async () => {
    writeFileSync(signalsPath, BAD_SHAPE);
    const attemptsSeen: number[] = [];
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'OUTPUT CONTRACT SECTION (self-contained)',
        reinvoke: async (_corrective: Prompt, attempt: number) => {
          attemptsSeen.push(attempt);
          // Every nudge leaves the bad file in place.
          return Result.ok(undefined);
        },
      },
      contract
    );
    expect(result.ok).toBe(false);
    // Original spawn (validated by the caller) + 2 nudges = 3 spawns; reinvoke saw indices 1, 2.
    expect(attemptsSeen).toEqual([1, 2]);
  });

  it('builds a signals-missing corrective when the file was never written', async () => {
    // No file on disk → signals-missing (InvalidStateError, correctable).
    let correctiveSeen: string | undefined;
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'OUTPUT CONTRACT SECTION (self-contained)',
        reinvoke: async (corrective: Prompt) => {
          correctiveSeen = corrective;
          writeFileSync(signalsPath, VALID);
          return Result.ok(undefined);
        },
      },
      contract
    );
    expect(result.ok).toBe(true);
    expect(correctiveSeen).toContain('You did not write');
  });

  it('builds a rejected-content corrective (not "did not write") when the root is literal null', async () => {
    // Mirrors the generator v0 migration: arrays get wrapped, anything else passes through untouched.
    const nullRootContract: AiOutputContract<ChangeSignal | DecisionSignal> = {
      ...contract,
      migrations: { 0: (raw) => (Array.isArray(raw) ? { schemaVersion: 1, signals: raw } : raw) },
    };
    writeFileSync(signalsPath, 'null');
    let correctiveSeen: string | undefined;
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'OUTPUT CONTRACT SECTION (self-contained)',
        reinvoke: async (corrective: Prompt) => {
          correctiveSeen = corrective;
          writeFileSync(signalsPath, VALID);
          return Result.ok(undefined);
        },
      },
      nullRootContract
    );
    expect(result.ok).toBe(true);
    expect(correctiveSeen).not.toContain('You did not write');
    expect(correctiveSeen).toContain('was read but rejected');
  });

  it('builds a rejected-content corrective (not "did not write") when the file is over the size cap', async () => {
    const body = JSON.stringify({ schemaVersion: 1, signals: 'x' });
    writeFileSync(signalsPath, body + ' '.repeat(SIGNALS_FILE_MAX_BYTES + 1 - body.length));
    let correctiveSeen: string | undefined;
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'OUTPUT CONTRACT SECTION (self-contained)',
        reinvoke: async (corrective: Prompt) => {
          correctiveSeen = corrective;
          writeFileSync(signalsPath, VALID);
          return Result.ok(undefined);
        },
      },
      contract
    );
    expect(result.ok).toBe(true);
    expect(correctiveSeen).not.toContain('You did not write');
    expect(correctiveSeen).toContain('was read but rejected');
  });

  it('builds an invalid-json corrective when the body was not valid JSON', async () => {
    writeFileSync(signalsPath, '{ not json');
    let correctiveSeen: string | undefined;
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'OUTPUT CONTRACT SECTION (self-contained)',
        reinvoke: async (corrective: Prompt) => {
          correctiveSeen = corrective;
          writeFileSync(signalsPath, VALID);
          return Result.ok(undefined);
        },
      },
      contract
    );
    expect(result.ok).toBe(true);
    expect(correctiveSeen).toContain('not valid JSON');
  });

  it('moves each rejected file aside before its nudge and names the saved copy', async () => {
    writeFileSync(signalsPath, BAD_SHAPE);
    const secondDraft = '{ not json';
    const seen: Array<{ corrective: string; signalsPresent: boolean }> = [];
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'ctx',
        reinvoke: async (corrective: Prompt, attempt: number) => {
          seen.push({ corrective, signalsPresent: existsSync(signalsPath) });
          writeFileSync(signalsPath, attempt === 1 ? secondDraft : VALID);
          return Result.ok(undefined);
        },
      },
      contract
    );
    expect(result.ok).toBe(true);
    expect(seen.map((s) => s.signalsPresent)).toEqual([false, false]);
    const saved = [join(tmp, 'signals.rejected-1.json'), join(tmp, 'signals.rejected-2.json')];
    expect(saved.map((p) => readFileSync(p, 'utf8'))).toEqual([BAD_SHAPE, secondDraft]);
    expect(seen[0]?.corrective).toContain(saved[0]);
    expect(seen[1]?.corrective).toContain(saved[1]);
    expect(seen[1]?.corrective).not.toContain(saved[0]);
    expect(readFileSync(signalsPath, 'utf8')).toBe(VALID);
  });

  it('repeats the problems of the saved copy when a nudge writes nothing', async () => {
    writeFileSync(signalsPath, BAD_SHAPE);
    const seen: string[] = [];
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'ctx',
        reinvoke: async (corrective: Prompt) => {
          seen.push(corrective);
          return Result.ok(undefined);
        },
      },
      contract
    );
    expect(seen).toHaveLength(2);
    expect(seen[1]).toContain('schema validation');
    expect(seen[1]).toContain(join(tmp, 'signals.rejected-1.json'));
    expect(result.ok ? undefined : result.error).toBeInstanceOf(ParseError);
  });

  it('names no saved copy when the file was never written', async () => {
    let correctiveSeen = '';
    await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 1,
        selfContainedContext: 'ctx',
        reinvoke: async (corrective: Prompt) => {
          correctiveSeen = corrective;
          return Result.ok(undefined);
        },
      },
      contract
    );
    expect(correctiveSeen).not.toContain('signals.rejected');
  });

  it('self-blocks on a non-correctable spawn error surfaced by the corrective re-invoke', async () => {
    writeFileSync(signalsPath, BAD_SHAPE);
    let calls = 0;
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'OUTPUT CONTRACT SECTION (self-contained)',
        reinvoke: async () => {
          calls += 1;
          return Result.error(new RateLimitError({ subCode: 'spawn-stderr', message: 'rate-limited' }) as DomainError);
        },
      },
      contract
    );
    // First validate fails (correctable schema-mismatch) → retry fires once → the corrective spawn
    // itself rate-limits → helper self-blocks on that spawn error without a second validate.
    expect(result.ok).toBe(false);
    expect(calls).toBe(1);
    if (!result.ok) expect(result.error).toBeInstanceOf(RateLimitError);
  });

  it('propagates an AbortError from the corrective re-invoke transparently', async () => {
    writeFileSync(signalsPath, BAD_SHAPE);
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'OUTPUT CONTRACT SECTION (self-contained)',
        reinvoke: async () => Result.error(new AbortError({ elementName: 'test', reason: 'cancelled' }) as DomainError),
      },
      contract
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBeInstanceOf(AbortError);
  });

  it('skips the retry entirely on a non-correctable MigrationGap error', async () => {
    // A migration gap is a harness-side version mismatch the AI cannot fix by re-emitting.
    const gapContract: AiOutputContract<ChangeSignal | DecisionSignal> = {
      schemaVersion: 3,
      signalsSchema: z.array(z.union([changeSignalSchema, decisionSignalSchema])),
      sidecars: [],
      migrations: { 1: (raw) => ({ ...(raw as object), schemaVersion: 2 }) },
      exampleSignals: [],
    };
    writeFileSync(
      signalsPath,
      JSON.stringify({
        schemaVersion: 1,
        signals: [{ type: 'change', text: 'x', timestamp: '2026-05-22T10:00:00.000Z' }],
      })
    );
    let calls = 0;
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'OUTPUT CONTRACT SECTION (self-contained)',
        reinvoke: async () => {
          calls += 1;
          return Result.ok(undefined);
        },
      },
      gapContract
    );
    expect(result.ok).toBe(false);
    expect(calls).toBe(0);
    if (!result.ok) expect(result.error).toBeInstanceOf(MigrationGapError);
  });

  it('skips the retry entirely on a non-correctable StorageError (harness-side I/O fault) from the FIRST validate', async () => {
    // A directory at signals.json's path reproduces a real StorageError (EISDIR is neither
    // ENOENT nor ENOTDIR, so validateSignalsFile falls into its generic read-failure branch)
    // without relying on a permission trick that behaves differently as root. Re-prompting the
    // AI to "write signals.json" cannot fix a harness-side path collision it did not cause.
    mkdirSync(signalsPath);
    let calls = 0;
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'OUTPUT CONTRACT SECTION (self-contained)',
        reinvoke: async () => {
          calls += 1;
          return Result.ok(undefined);
        },
      },
      contract
    );
    expect(result.ok).toBe(false);
    expect(calls).toBe(0);
    if (!result.ok) expect(result.error).toBeInstanceOf(StorageError);
  });

  it('self-blocks WITHOUT a further nudge when a later revalidation turns non-correctable (StorageError) mid-loop', async () => {
    // First validate: correctable schema-mismatch → one nudge fires. The corrective spawn's
    // rewrite leaves a directory at signals.json's path instead of a file (e.g. a confused
    // AI turn) → the SECOND validateSignalsFile call hits the same EISDIR StorageError. The
    // loop must not spend a second nudge re-prompting for something re-emitting content can't
    // fix — `calls` must stay at 1, not reach `correctiveRetries` (2).
    writeFileSync(signalsPath, BAD_SHAPE);
    let calls = 0;
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: unwrapPath(tmp),
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'OUTPUT CONTRACT SECTION (self-contained)',
        reinvoke: async () => {
          calls += 1;
          rmSync(signalsPath, { recursive: true, force: true });
          mkdirSync(signalsPath);
          return Result.ok(undefined);
        },
      },
      contract
    );
    expect(result.ok).toBe(false);
    expect(calls).toBe(1);
    if (!result.ok) expect(result.error).toBeInstanceOf(StorageError);
  });
});
