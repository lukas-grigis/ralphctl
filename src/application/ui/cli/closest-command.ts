/** "Did you mean" for the root command; commander only suggests for subcommands. */

const MAX_EDITS = 2;

const editDistance = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const substitution = (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      next.push(Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, substitution));
    }
    row = next;
  }
  return row[b.length] ?? 0;
};

/** The registered command nearest to `verb`, or `undefined` when none is close enough to be a typo. */
export const closestCommand = (verb: string, commands: readonly string[]): string | undefined => {
  const ranked = commands
    .map((name) => ({ name, distance: editDistance(verb, name) }))
    .filter(({ name, distance }) => distance <= MAX_EDITS && distance < name.length)
    .sort((a, b) => a.distance - b.distance);
  return ranked[0]?.name;
};
