/**
 * Pure helpers for sprint branch names.
 *
 * Sanitisation mirrors a conservative subset of `git check-ref-format`, so a typo is named at the
 * prompt instead of surfacing as a git error after the answer was given.
 */

const MAX_BRANCH_NAME_LENGTH = 250;

interface BranchNameRule {
  readonly breaks: (name: string) => boolean;
  readonly problem: string;
}

/** First match wins, so the broad character check sits before the positional ones. */
const BRANCH_NAME_RULES: readonly BranchNameRule[] = [
  { breaks: (n) => n.length === 0, problem: 'Type a name for the branch.' },
  {
    breaks: (n) => n.length > MAX_BRANCH_NAME_LENGTH,
    problem: `That is too long. Use at most ${String(MAX_BRANCH_NAME_LENGTH)} characters.`,
  },
  {
    breaks: (n) => !/^[a-zA-Z0-9/_.-]+$/.test(n),
    problem: 'Use only letters, digits and / _ . - (no spaces).',
  },
  // Git accepts the ref but then resolves the name to the current commit instead of the branch.
  { breaks: (n) => n === 'HEAD', problem: 'Git reserves the name HEAD. Pick another one.' },
  { breaks: (n) => n.includes('..'), problem: 'A name cannot contain two dots in a row.' },
  { breaks: (n) => n.includes('//'), problem: 'A name cannot contain two slashes in a row.' },
  // A leading hyphen would parse as a CLI flag.
  { breaks: (n) => /^[-/]/.test(n), problem: 'A name cannot start with - or /.' },
  { breaks: (n) => /[./]$/.test(n), problem: 'A name cannot end with . or /.' },
  { breaks: (n) => /(?:^|\/)\./.test(n), problem: 'No part of a name can start with a dot.' },
  { breaks: (n) => /\.lock(?:\/|$)/.test(n), problem: 'No part of a name can end with .lock.' },
];

/** What is wrong with a branch name, in words for the user; `undefined` when it is usable. */
export const branchNameProblem = (name: string): string | undefined =>
  BRANCH_NAME_RULES.find((rule) => rule.breaks(name))?.problem;

export const isValidBranchName = (name: string): boolean => branchNameProblem(name) === undefined;

const SHORT_ID_LENGTH = 8;

/**
 * Branch name for a sprint: `ralphctl/<sprint-slug>-<short id>`. Slugs are unique only per project,
 * so the id keeps two sprints apart. It is the id's tail because the head is a timestamp.
 */
export const generateBranchName = (sprintSlug: string, sprintId: string): string =>
  `ralphctl/${sprintSlug}-${sprintId.slice(-SHORT_ID_LENGTH)}`;

/** What `git rev-parse --abbrev-ref HEAD` prints when no branch is checked out. */
export const DETACHED_HEAD = 'HEAD';

/**
 * True for a branch no pull request can start from: `main`, `master`, or the remote's default branch.
 * Both names count even when the default is another one, because they are trunks by convention.
 */
export const isBaseBranch = (name: string, remoteDefault?: string): boolean =>
  name === 'main' || name === 'master' || name === remoteDefault;
