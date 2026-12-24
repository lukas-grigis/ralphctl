import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Result } from '@src/domain/result.ts';
import { ProcessCrashError } from '@src/domain/value/error/process-crash-error.ts';
import { RateLimitError } from '@src/domain/value/error/rate-limit-error.ts';
import { validateSignalsFileWithCorrectiveRetry } from '@src/integration/ai/contract/_engine/corrective-retry.ts';
import { generatorOutputContract } from '@src/application/flows/implement/leaves/generator.contract.ts';
import { createClaudeProvider } from '@src/integration/ai/providers/claude/headless.ts';
import { FULL_AUTO } from '@src/integration/ai/providers/_engine/session-permissions.ts';
import type { SessionId } from '@src/integration/ai/providers/_engine/session-id.ts';
import { makeProviderSpawn, type ProviderSpawnScripts } from '@tests/fixtures/provider-spawn-fake.ts';
import { createCapturingBus } from '@tests/fixtures/capturing-event-bus.ts';
import { noopLogger } from '@tests/fixtures/noop-logger.ts';
import { absolutePath } from '@tests/fixtures/domain.ts';
import { makeTmpRoot } from '@tests/fixtures/tmp-root.ts';

const TRUNCATED = '{"schemaVersion":1,"signals":[';
const USAGE_LIMIT = `${JSON.stringify({
  type: 'result',
  subtype: 'success',
  is_error: true,
  result: 'Claude AI usage limit reached|1766350000',
  session_id: 's1',
})}\n`;

describe('a corrective respawn that fails, with the real provider adapter', () => {
  let root: Awaited<ReturnType<typeof makeTmpRoot>>;
  beforeEach(async () => {
    root = await makeTmpRoot();
  });
  afterEach(async () => {
    await root.cleanup();
  });

  const correctAfter = async (child: Extract<ProviderSpawnScripts, readonly unknown[]>[number]) => {
    const signalsFile = join(String(root.root), 'signals.json');
    await fs.writeFile(signalsFile, TRUNCATED);
    const { spawn, calls } = makeProviderSpawn([child]);
    const provider = createClaudeProvider({
      rateLimitRetries: 2,
      eventBus: createCapturingBus().bus,
      spawn,
      backoffSchedule: [1, 1],
    });
    const result = await validateSignalsFileWithCorrectiveRetry(
      {
        outputDir: root.root,
        logger: noopLogger,
        correctiveRetries: 2,
        selfContainedContext: 'ctx',
        reinvoke: async (prompt) => {
          const respawn = await provider.generate({
            prompt,
            cwd: root.root,
            model: 'claude-sonnet-4-6',
            permissions: FULL_AUTO,
            signalsFile: absolutePath(signalsFile),
            resume: 's1' as SessionId,
          });
          return respawn.ok ? Result.ok(undefined) : Result.error(respawn.error);
        },
      },
      generatorOutputContract
    );
    return { result, spawns: calls.length };
  };

  it('waits out a usage limit and reports it, instead of taking the rejected file for finished work', async () => {
    const { result, spawns } = await correctAfter({ stdoutChunks: [USAGE_LIMIT], exitCode: 1 });
    expect(result.ok ? undefined : result.error).toBeInstanceOf(RateLimitError);
    expect(spawns).toBe(3);
  });

  it('reports a crash as a crash', async () => {
    const { result, spawns } = await correctAfter({ stderrChunks: ['boom'], exitCode: 137 });
    expect(result.ok ? undefined : result.error).toBeInstanceOf(ProcessCrashError);
    expect(spawns).toBe(1);
  });
});
