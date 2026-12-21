/**
 * Modal help reference. Renders a card listing every binding by area. The global key handler
 * intercepts `?` to open / close it; while open, every other global key is suspended (only
 * `esc` and `?` close).
 *
 * Per-view local hints (registered via {@link useViewHints}) are surfaced as the top section
 * so the overlay matches what the user can actually press right now. Static sections (global,
 * lists, execute) follow.
 *
 * Scroll model (active when content overflows the viewport):
 *   ↑ / ↓         → one line
 *   PgUp / PgDn   → one viewport
 *   lines X–Y of N footer cue when scrollable
 *
 * The overlay sits inside a view's scroll region and is sized to exactly what that region has left
 * ({@link useFittedRows}), so the page itself never scrolls under it: the cue stays on screen and a
 * page that was scrolled down snaps back to the top when help opens.
 *
 * Windowing invariant: **one {@link HelpRow} renders exactly one terminal row**. The blank line
 * before each non-first section title is therefore a real `blank` row in the array rather than a
 * `marginTop` on the title, and a long row is cut rather than wrapped — otherwise a window would
 * render taller than its budget, overflowing the card and making the `lines X–Y of N` counter
 * name rows nobody can see.
 */

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box, type DOMElement, measureElement, Text, useBoxMetrics, useInput } from 'ink';
import { glyphs, inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import { keySections } from '@src/application/ui/tui/runtime/keyboard-map.ts';
import { SIGNAL_LABEL_COLOR } from '@src/application/ui/tui/components/tasks-panel-internals/signal-rows.tsx';
import { useActiveHints } from '@src/application/ui/tui/runtime/use-view-hints.tsx';
import { useShortTerminal } from '@src/application/ui/tui/runtime/use-short-terminal.ts';
import { useTerminalSize } from '@src/application/ui/tui/runtime/use-terminal-size.ts';

/** Floor on the scrollable body so a tiny terminal still shows something. */
const MIN_BODY_ROWS = 1;

/** The box around `node` that satisfies `match`, nearest first. */
const ancestorWhere = (node: DOMElement, match: (box: DOMElement) => boolean): DOMElement | undefined => {
  let current = node.parentNode;
  while (current !== undefined && !match(current)) current = current.parentNode;
  return current;
};

/** The view's scroll viewport, provided something above fixes its height; otherwise it just grows with its content. */
const boundedViewport = (body: DOMElement): DOMElement | undefined => {
  const viewport = ancestorWhere(body, (box) => box.style.overflowY === 'hidden');
  if (viewport === undefined) return undefined;
  return ancestorWhere(viewport, (box) => box.style.height !== undefined) === undefined ? undefined : viewport;
};

/**
 * Rows the list may use: whatever the scroll viewport has left once everything else in it (section
 * stamp, card frame, cue) is drawn. Measured, because the chrome above it differs per view, width and
 * open banner. Starts at the floor, so the first layout always fits and the page scroll returns to 0.
 */
const useFittedRows = (bodyRef: React.RefObject<DOMElement | null>, termRows: number): number => {
  const viewportRef = useRef<DOMElement | null>(null);
  const [rows, setRows] = useState(MIN_BODY_ROWS);
  // Re-renders this component when the viewport resizes without it, e.g. a banner appears below.
  useBoxMetrics(viewportRef as React.RefObject<DOMElement>);
  // No dep array: any render can change the chrome. It settles at once, since `used` leaves the list itself out.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (body === null) return;
    const viewport = boundedViewport(body);
    viewportRef.current = viewport ?? null;
    const available = viewport === undefined ? termRows : measureElement(viewport).height;
    const everything = (viewport?.childNodes[0] as DOMElement | undefined) ?? ancestorWhere(body, isRoot) ?? body;
    const used = measureElement(everything).height - measureElement(body).height;
    if (available > 0) setRows(Math.max(MIN_BODY_ROWS, available - used));
  });
  return rows;
};

const isRoot = (box: DOMElement): boolean => box.parentNode === undefined;

/** `HelpRow.kind` discriminant for a section header row. */
const SECTION_TITLE = 'section-title';
/** `HelpRow.kind` discriminant for the spacer row that precedes a non-first section title. */
const BLANK = 'blank';

/** Width of the left column: the longest key chord plus a gap. */
const KEY_COLUMN = 20;

interface HelpRow {
  readonly kind: 'section-title' | 'binding' | 'blank';
  readonly title?: string;
  readonly keys?: readonly string[];
  readonly label?: string;
  readonly description?: string | undefined;
  readonly color?: string | undefined;
}

/** Renders one row of the flattened help list — a section spacer, a section title, a key-chord
 * binding, or a plain reference row (signal vocabulary etc. with no key chord). Every branch
 * occupies exactly one terminal row. */
const HelpRowView = ({ row }: { readonly row: HelpRow }): React.JSX.Element => {
  if (row.kind === BLANK) {
    return <Text> </Text>;
  }
  if (row.kind === SECTION_TITLE) {
    return (
      <Box>
        <Text bold>{row.title}</Text>
      </Box>
    );
  }
  const rowKeys = row.keys ?? [];
  if (rowKeys.length > 0) {
    return (
      <Box>
        <Box width={KEY_COLUMN} flexShrink={0}>
          <Text color={inkColors.highlight} wrap="truncate-end">
            {rowKeys.join(' · ')}
          </Text>
        </Box>
        <Text dimColor wrap="truncate-end">
          {row.label}
        </Text>
      </Box>
    );
  }
  return (
    <Box>
      <Box width={KEY_COLUMN} flexShrink={0}>
        <Text color={row.color ?? SIGNAL_LABEL_COLOR[row.label ?? ''] ?? inkColors.info} bold>
          {row.label}
        </Text>
      </Box>
      <Text dimColor wrap="truncate-end">
        {row.description ?? ''}
      </Text>
    </Box>
  );
};

/**
 * Pushes a section title, preceded by `spacing.section` blank rows unless it opens the list.
 * The spacer is a row (not a margin) so the windowing math stays one-row-per-`HelpRow`.
 */
const pushSectionTitle = (rows: HelpRow[], title: string): void => {
  if (rows.length > 0) {
    for (let i = 0; i < spacing.section; i++) rows.push({ kind: BLANK });
  }
  rows.push({ kind: SECTION_TITLE, title });
};

/** Flattens the local view hints + every static keymap section into one renderable row list. */
const buildHelpRows = (localHints: ReturnType<typeof useActiveHints>): readonly HelpRow[] => {
  const rows: HelpRow[] = [];

  if (localHints.length > 0) {
    pushSectionTitle(rows, 'This view');
    for (const h of localHints) {
      rows.push({ kind: 'binding', keys: [h.keys], label: h.label });
    }
  }

  for (const section of keySections) {
    pushSectionTitle(rows, section.title);
    for (const b of section.bindings) {
      rows.push({
        kind: 'binding',
        keys: b.keys,
        label: b.label,
        description: b.description,
        color: b.color,
      });
    }
  }

  return rows;
};

export const HelpOverlay = (): React.JSX.Element => {
  const localHints = useActiveHints();
  const term = useTerminalSize();
  const short = useShortTerminal();
  const [offset, setOffset] = useState(0);
  const bodyRef = useRef<DOMElement | null>(null);

  // Build a flat array of renderable rows from all sections so we can window them.
  const allRows = useMemo((): readonly HelpRow[] => buildHelpRows(localHints), [localHints]);

  const bodyRows = useFittedRows(bodyRef, term.rows);
  const lineCount = allRows.length;
  const maxOffset = Math.max(0, lineCount - bodyRows);
  const clamp = (n: number): number => Math.max(0, Math.min(n, maxOffset));

  // A taller terminal can leave the offset past the new end.
  useEffect(() => {
    setOffset((o) => Math.min(o, maxOffset));
  }, [maxOffset]);

  // Reset scroll when content changes (e.g. view switches while overlay is open).
  useEffect(() => {
    setOffset(0);
  }, [lineCount]);

  useInput((input, key) => {
    // Only scroll when content overflows.
    if (maxOffset === 0) return;
    if (key.upArrow) {
      setOffset((o) => clamp(o - 1));
      return;
    }
    if (key.downArrow) {
      setOffset((o) => clamp(o + 1));
      return;
    }
    if (key.pageUp) {
      setOffset((o) => clamp(o - bodyRows));
      return;
    }
    if (key.pageDown) {
      setOffset((o) => clamp(o + bodyRows));
    }
    // esc and `?` are handled by the global key handler before reaching here.
    void input;
  });

  const visibleRows = allRows.slice(offset, offset + bodyRows);

  return (
    <Box flexDirection="column" paddingX={spacing.indent} paddingY={short ? 0 : spacing.section}>
      <Box
        flexDirection="column"
        borderStyle="round"
        borderColor={inkColors.primary}
        paddingX={spacing.indent}
        paddingY={0}
      >
        <Box justifyContent="space-between">
          <Text color={inkColors.primary} bold>
            {glyphs.badge} Keyboard reference
          </Text>
          <Text dimColor>esc · ? to close</Text>
        </Box>
        <Box ref={bodyRef} flexDirection="column" marginTop={spacing.section}>
          {visibleRows.map((row, idx) => (
            <HelpRowView key={`${row.kind}-${String(offset + idx)}`} row={row} />
          ))}
        </Box>
        {maxOffset > 0 && (
          <Box marginTop={spacing.section} justifyContent="space-between">
            <Text dimColor>
              lines {String(offset + 1)}–{String(Math.min(lineCount, offset + bodyRows))} of {String(lineCount)}
            </Text>
            <Text dimColor>
              {glyphs.bullet} ↑/↓ scroll {glyphs.bullet} PgUp/PgDn page
            </Text>
          </Box>
        )}
      </Box>
    </Box>
  );
};
