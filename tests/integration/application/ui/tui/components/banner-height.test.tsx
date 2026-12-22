/** The boxed banner needs height: on a short terminal it gives way to the one-line strip so the page body stays on screen. */

import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { Banner, type BannerProps } from '@src/application/ui/tui/components/banner.tsx';
import { renderAtSize } from '@tests/helpers/render-at-size.tsx';

const frameAt = (columns: number, rows: number, props: BannerProps = {}): string => {
  const r = renderAtSize(<Banner {...props} />, { columns, rows });
  const frame = stripVTControlCharacters(r.lastFrame() ?? '');
  r.unmount();
  return frame;
};

describe('Banner height', () => {
  it.each([
    [80, 24],
    [100, 30],
    [140, 45],
    [200, 50],
  ])('is the compact strip at %i x %i', (columns, rows) => {
    const frame = frameAt(columns, rows);
    expect(frame).toContain('ralphctl');
    expect(frame.split('\n').filter((l) => l.trim() !== '').length).toBeLessThanOrEqual(2);
  });

  it('keeps the boxed wordmark on a tall, wide terminal', () => {
    const frame = frameAt(140, 60);
    expect(frame).toContain('╭');
    expect(frame).not.toContain('ralphctl ');
    expect(frame.split('\n').length).toBeGreaterThan(8);
  });

  it.each([
    [80, 40],
    [140, 46],
    [90, 60],
  ])('keeps the wordmark without its frame on Home at %i x %i', (columns, rows) => {
    const frame = frameAt(columns, rows, { wordmark: true });
    expect(frame).toContain('██████╗');
    expect(frame).toContain('🍩');
    expect(frame).not.toContain('╭');
    expect(frame.trimEnd().split('\n')).toHaveLength(7);
  });

  it.each([
    [80, 24],
    [79, 50],
  ])('falls back to the strip on Home at %i x %i', (columns, rows) => {
    expect(frameAt(columns, rows, { wordmark: true })).not.toContain('██');
  });

  it('respects the banner toggle on Home', () => {
    expect(frameAt(140, 46, { wordmark: true, compact: true })).not.toContain('██');
  });
});
