import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEMO_MARKER_FILENAME, seedDemoWorkspace } from '@src/application/demo/seed.ts';
import { createAtomicWriteFile } from '@src/integration/io/write-file-atomic.ts';
import type { RunCommand, RunCommandOptions } from '@src/integration/io/run-command.ts';
import { absolutePath } from '@tests/fixtures/domain.ts';

describe('seedDemoWorkspace — a git call that never finishes', () => {
  let root: string;
  const seen: Array<RunCommandOptions | undefined> = [];
  const hangingGit: RunCommand = async (_name, _args, opts) => {
    seen.push(opts);
    return { ok: false, code: null, stdout: '', stderr: '', timedOut: true };
  };
  const seed = (home: string) =>
    seedDemoWorkspace(
      { runCommand: hangingGit, writeFile: createAtomicWriteFile() },
      { homeDir: absolutePath(home), token: 'abcd1234' }
    );

  beforeEach(async () => {
    seen.length = 0;
    root = await fs.mkdtemp(join(tmpdir(), 'ralphctl-seed-'));
  });

  afterEach(async () => fs.rm(root, { recursive: true, force: true }));

  it('leaves the marker behind so the next run may reseed, and names the timeout', async () => {
    const home = join(root, 'sandbox');
    const result = await seed(home);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toMatch(/git init .* timed out after 60s/);
    expect(seen[0]?.timeoutMs).toBe(60_000);
    await expect(fs.access(join(home, DEMO_MARKER_FILENAME))).resolves.toBeUndefined();
  });

  it('does not mark a directory that already held files when seeding fails', async () => {
    await fs.writeFile(join(root, 'mine.txt'), 'x');
    await seed(root);
    await expect(fs.access(join(root, DEMO_MARKER_FILENAME))).rejects.toThrow();
  });
});
