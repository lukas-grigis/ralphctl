// git runs without a terminal to prompt on, so missing credentials must come from a helper or agent.
// Only ssh's key rejection — a hook's own "Permission denied" (a non-executable script) is no credential issue.
const AUTH_FAILURE_RE =
  /terminal prompts disabled|could not read (?:username|password)|authentication failed|permission denied \([\w,-]*publickey|host key verification failed/i;
const AUTH_HINT =
  ' — configure a git credential helper (e.g. `gh auth setup-git`) or load your key into an SSH agent; ralphctl cannot answer a credential prompt';

/** What git printed, plus the remedy when it failed for lack of credentials. */
export const withAuthHint = (output: string): string => `${output}${AUTH_FAILURE_RE.test(output) ? AUTH_HINT : ''}`;
