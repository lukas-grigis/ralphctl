import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findGitRoot } from '@src/application/ui/tui/runtime/find-git-root.ts';

describe('findGitRoot', () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'ralphctl-gitroot-'));
    await fs.mkdir(join(root, 'repo', 'src', 'deep'), { recursive: true });
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));

  it('walks up from a subfolder to the clone', async () => {
    await fs.mkdir(join(root, 'repo', '.git'));
    expect(await findGitRoot(join(root, 'repo', 'src', 'deep'))).toBe(join(root, 'repo'));
  });

  it('accepts a worktree, whose .git is a file', async () => {
    await fs.writeFile(join(root, 'repo', '.git'), 'gitdir: elsewhere');
    expect(await findGitRoot(join(root, 'repo'))).toBe(join(root, 'repo'));
  });

  it('never offers a home directory kept under git', async () => {
    await fs.mkdir(join(root, '.git'));
    expect(await findGitRoot(join(root, 'repo'), root)).toBeUndefined();
  });
});
