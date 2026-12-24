/**
 * Banner — the persistent header. Always rendered above every view so the user has a fixed
 * visual anchor as they navigate. Three sizes:
 *
 *  - `full` (every view on a tall, wide terminal): wordmark art inside a thin frame plus the quote rail.
 *  - `wordmark` (Home on a mid-size terminal): the same art and quote without the frame, 7 rows.
 *  - `compact` (otherwise): a single typographic strip with a rule line below it.
 *
 * Stable per process: rolling the gradient or the quote on every navigation reads as visual
 * jitter; one frozen value per launch keeps the chrome calm.
 */

import React from 'react';
import { Box, Text } from 'ink';
import { banner, getRandomQuote } from '@src/application/ui/tui/theme/banner.ts';
import { paintMultiline, palettes } from '@src/application/ui/tui/theme/gradient.ts';
import { glyphs, inkColors, spacing } from '@src/application/ui/tui/theme/tokens.ts';
import { useTerminalSize } from '@src/application/ui/tui/runtime/use-terminal-size.ts';
import { useShortTerminal } from '@src/application/ui/tui/runtime/use-short-terminal.ts';
import { Divider } from '@src/application/ui/tui/components/divider.tsx';
import { CLI_METADATA } from '@src/business/version/cli-metadata.ts';

const STABLE_ART = paintMultiline(banner.art, palettes.donut);
const STABLE_WORDMARK = paintMultiline(banner.wordmark, palettes.donut);
const STABLE_QUOTE = getRandomQuote();

/** Banner art is roughly 92 cells wide. Below this we auto-switch to compact. */
const MIN_FULL_WIDTH = 100;

/** The boxed banner (12 rows) only stays when Home's whole menu still fits under it; measured: all groups need 54 rows. */
const MIN_FULL_ROWS = 56;

/** The bare wordmark is 66 cells wide; 80 keeps the longest quote and the version on one line. */
const MIN_WORDMARK_WIDTH = 80;

/** Whether the boxed banner is drawn at this size, so views that budget rows reserve the right amount. */
export const isFullBanner = (columns: number, rows: number): boolean =>
  columns >= MIN_FULL_WIDTH && rows >= MIN_FULL_ROWS;

export interface BannerProps {
  /**
   * When true, render the compact single-line strip even on home — useful for narrow shells.
   * When `undefined` the banner picks based on terminal width and height.
   */
  readonly compact?: boolean;
  /** Home only: keep the wordmark, frameless, where the boxed banner no longer fits. */
  readonly wordmark?: boolean;
}

const QuoteLine = (): React.JSX.Element => (
  <Text wrap="truncate-end">
    <Text dimColor italic>
      🍩 &quot;{STABLE_QUOTE}&quot;
    </Text>
    <Text dimColor>
      {'   '}
      {glyphs.bullet} v{CLI_METADATA.currentVersion}
    </Text>
  </Text>
);

export const Banner = ({ compact, wordmark = false }: BannerProps): React.JSX.Element => {
  const { columns, rows } = useTerminalSize();
  const isShort = useShortTerminal();
  const isCompact = compact ?? !isFullBanner(columns, rows);
  if (wordmark && compact !== true && isCompact && !isShort && columns >= MIN_WORDMARK_WIDTH) {
    return (
      <Box flexDirection="column" paddingX={spacing.indent}>
        <Text>{STABLE_WORDMARK}</Text>
        <QuoteLine />
      </Box>
    );
  }
  if (isCompact) {
    return (
      <Box flexDirection="column">
        <Box paddingX={spacing.indent} justifyContent="space-between">
          <Box>
            <Text bold color={inkColors.primary}>
              ralphctl
            </Text>
            <Text dimColor>
              {'  '}
              {glyphs.bullet} {banner.tagline}
            </Text>
          </Box>
          <Text dimColor>v{CLI_METADATA.currentVersion}</Text>
        </Box>
        <Divider />
      </Box>
    );
  }
  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={inkColors.primary}
      borderDimColor
      paddingX={6}
      paddingY={0}
    >
      <Box alignItems="center" justifyContent="center">
        <Text>{STABLE_ART}</Text>
      </Box>
      <Box alignItems="center" justifyContent="center" marginTop={spacing.section}>
        <QuoteLine />
      </Box>
    </Box>
  );
};
