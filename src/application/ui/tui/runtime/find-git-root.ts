import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** `.git` is a directory in a clone and a file in a worktree or submodule. */
export const isGitRoot = async (dir: string): Promise<boolean> =>
  fs.stat(join(dir, '.git')).then(
    () => true,
    () => false
  );

/** Nearest git root at or above `from`. A home directory under git holds dotfiles, not the project someone wants to set up. */
export const findGitRoot = async (from: string, home: string = homedir()): Promise<string | undefined> => {
  let dir = from;
  while (dir !== home) {
    if (await isGitRoot(dir)) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
  return undefined;
};
