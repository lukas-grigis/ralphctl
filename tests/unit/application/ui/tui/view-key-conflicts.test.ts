/**
 * A key a view advertises must not also be a global key: the global handler sees the same
 * keystroke, navigates away and unmounts the view before its own action finishes.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  contextualKeys,
  executeKeys,
  globalKeys,
  type KeyBinding,
  pickerKeys,
  tasksPanelKeys,
} from '@src/application/ui/tui/runtime/keyboard-map.ts';

const VIEWS_DIR = join(process.cwd(), 'src/application/ui/tui/views');

const GLOBAL_LETTERS: ReadonlySet<string> = new Set(
  (Object.values(globalKeys) as KeyBinding[]).flatMap((b) => b.keys).filter((k) => k.length === 1)
);

/** `file: key` pairs where the view and the global handler share the key on purpose. */
const SHARED_ON_PURPOSE: Readonly<Record<string, string>> = {
  'sprint-detail-internals/shortcuts.ts: n': 'makes the viewed sprint current, then the global key opens Flows',
  'sprint-detail-internals/shortcuts.ts: q': 'global q only quits on Home',
  'execute-view-internals/use-execute-input.ts: g': 'only a footer hint for the global key',
  'sprint-detail-internals/detail-body.tsx: q': 'global q only quits on Home',
};

const sources = (): readonly string[] =>
  readdirSync(VIEWS_DIR, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f));

/** Keys a view source binds or advertises: `keys: 'a/b'`, `keys: ['a', 'b']`, `input === 'a'`, one-letter action maps. */
const boundKeys = (source: string): readonly string[] => [
  ...[...source.matchAll(/\bkeys: '([^']+)'/g)].flatMap((m) => (m[1] ?? '').split('/')),
  ...[...source.matchAll(/\bkeys: \[([^\]]+)\]/g)].flatMap((m) =>
    [...(m[1] ?? '').matchAll(/'([^']+)'/g)].map((k) => k[1] ?? '')
  ),
  ...[...source.matchAll(/\binput === '([^']+)'/g)].map((m) => m[1] ?? ''),
  ...[...source.matchAll(/^ {4}([A-Za-z]): \(\w+\) => /gm)].map((m) => m[1] ?? ''),
];

describe('view keys vs global keys', () => {
  it('finds the keys it is meant to guard', () => {
    const projectDetail = readFileSync(join(VIEWS_DIR, 'project-detail-view.tsx'), 'utf8');
    expect(boundKeys(projectDetail)).toEqual(expect.arrayContaining(['c', 't', 'd', 'r']));
  });

  it('no view reuses a global key unless it is declared here', () => {
    const conflicts = sources().flatMap((file) => {
      const keys = boundKeys(readFileSync(join(VIEWS_DIR, file), 'utf8'));
      return [...new Set(keys)]
        .filter((k) => GLOBAL_LETTERS.has(k))
        .map((k) => `${relative('.', file)}: ${k}`)
        .filter((id) => SHARED_ON_PURPOSE[id] === undefined);
    });
    expect(conflicts).toEqual([]);
  });

  it('no documented view key repeats a global key', () => {
    const documented = [contextualKeys, pickerKeys, executeKeys, tasksPanelKeys].flatMap((map) =>
      (Object.values(map) as KeyBinding[]).flatMap((b) => b.keys)
    );
    expect(documented.filter((k) => GLOBAL_LETTERS.has(k))).toEqual([]);
  });
});
