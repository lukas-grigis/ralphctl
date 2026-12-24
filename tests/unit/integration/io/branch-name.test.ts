import { describe, expect, it } from 'vitest';
import {
  branchNameProblem,
  generateBranchName,
  isBaseBranch,
  isValidBranchName,
} from '@src/integration/io/branch-name.ts';

const SPRINT_ID = '01928f64-7e9d-7c5d-9c11-0123cafef00d';

describe('generateBranchName', () => {
  it('reads as the sprint slug plus a short id', () => {
    expect(generateBranchName('add-login', SPRINT_ID)).toBe('ralphctl/add-login-cafef00d');
  });

  it('separates sprints of the same slug created in the same second', () => {
    const sibling = '01928f64-7e9d-7c5d-9c11-0123deadbeef';
    expect(generateBranchName('add-login', SPRINT_ID)).not.toBe(generateBranchName('add-login', sibling));
  });

  it('is always a valid branch name, even for the longest slug', () => {
    expect(isValidBranchName(generateBranchName('a'.repeat(64), SPRINT_ID))).toBe(true);
  });
});

describe('isValidBranchName', () => {
  it('accepts plain alphanumerics, slashes, hyphens, underscores, dots', () => {
    expect(isValidBranchName('feature/x_1.0-rc')).toBe(true);
  });

  it('rejects empty string', () => {
    expect(isValidBranchName('')).toBe(false);
  });

  it('rejects strings longer than 250 chars', () => {
    expect(isValidBranchName('a'.repeat(251))).toBe(false);
  });

  it('rejects characters outside the conservative regex', () => {
    expect(isValidBranchName('has space')).toBe(false);
    expect(isValidBranchName('has~tilde')).toBe(false);
    expect(isValidBranchName('has?qmark')).toBe(false);
  });

  it('rejects forbidden git ref patterns', () => {
    expect(isValidBranchName('a..b')).toBe(false);
    expect(isValidBranchName('trailing.')).toBe(false);
    expect(isValidBranchName('trailing/')).toBe(false);
    expect(isValidBranchName('locky.lock')).toBe(false);
    expect(isValidBranchName('-leading-hyphen')).toBe(false);
    expect(isValidBranchName('double//slash')).toBe(false);
    expect(isValidBranchName('/leading-slash')).toBe(false);
    expect(isValidBranchName('.hidden')).toBe(false);
    expect(isValidBranchName('feature/.hidden')).toBe(false);
    expect(isValidBranchName('a.lock/b')).toBe(false);
    expect(isValidBranchName('HEAD')).toBe(false);
  });
});

describe('branchNameProblem', () => {
  it('says nothing about a usable name', () => {
    expect(branchNameProblem('feature/login')).toBeUndefined();
  });

  it.each([
    ['', 'Type a name'],
    ['a'.repeat(251), '250'],
    ['my branch', 'spaces'],
    ['a..b', 'two dots'],
    ['-x', 'start with'],
    ['x/', 'end with'],
    ['x.lock', '.lock'],
    ['HEAD', 'HEAD'],
  ])('names what is wrong with %j', (name, reason) => {
    expect(branchNameProblem(name)).toContain(reason);
  });
});

describe('isBaseBranch', () => {
  it('knows main and master without being told, and the default branch when it is', () => {
    expect(isBaseBranch('main')).toBe(true);
    expect(isBaseBranch('master', 'develop')).toBe(true);
    expect(isBaseBranch('develop', 'develop')).toBe(true);
  });

  it('leaves every other branch alone', () => {
    expect(isBaseBranch('develop')).toBe(false);
    expect(isBaseBranch('main-menu', 'main')).toBe(false);
  });
});
