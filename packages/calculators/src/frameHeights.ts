/**
 * Fixed calculator frame heights (R3.13: the parent's CSS sets them, and the frame never reports its size).
 *
 * Fields wrap into fewer columns on narrow screens, so one height cannot fit: the same calculator can be
 * twice as tall on a phone. scripts/measure-layout.ts records the tallest reachable state at every page width
 * in MEASURED_WIDTHS, and each calculator gets a new height wherever its own content gets shorter or taller.
 */
import measured from "../measured-layout.json" with { type: "json" };

const FIRST_WIDTH_PX = 320;
const LAST_WIDTH_PX = 1_160;
/** Page widths that are measured, in CSS px: every 10px, and both sides of the switch to two columns. */
export const MEASURED_WIDTHS: readonly number[] = [
  ...Array.from({ length: (LAST_WIDTH_PX - FIRST_WIDTH_PX) / 10 + 1 }, (_, i) => FIRST_WIDTH_PX + i * 10),
  1_023,
  1_024,
].sort((a, b) => a - b);

/** Room for one more wrapped line in another platform's font. */
export const FRAME_MARGIN_PX = 24;
/** A smaller drop does not start a new height. */
export const MIN_BAND_DROP_PX = 24;
const UNMEASURED_HEIGHT_PX = 1_200;

export interface FrameHeight {
  readonly minWidthPx: number;
  readonly heightPx: number;
}

export interface MeasuredCalculator {
  readonly layoutSignature: string;
  /** Tallest reachable state in px. Each entry holds from its page width up to the next entry's. */
  readonly tallestPx: Readonly<Record<string, number>>;
}

export interface MeasuredLayout {
  readonly browser: string;
  readonly platform: string;
  readonly measuredOnUtcDate: string;
  readonly calculators: Readonly<Record<string, MeasuredCalculator>>;
  /** Real paragraph sizes where lines are longest: the widest single-column page, and the desktop column. */
  readonly paragraphs: Readonly<Record<"mobile" | "desktop", readonly { readonly characters: number; readonly heightPx: number }[]>>;
}

export const MEASURED_LAYOUT: MeasuredLayout = measured;

/** The measured height at each of MEASURED_WIDTHS. */
export function measuredHeights(calculator: MeasuredCalculator): readonly number[] {
  let height = calculator.tallestPx[String(FIRST_WIDTH_PX)];
  if (height === undefined) throw new Error(`No height was measured at ${FIRST_WIDTH_PX}px`);
  return MEASURED_WIDTHS.map((width) => (height = calculator.tallestPx[String(width)] ?? height!));
}

/**
 * The height needed at one measured width. Text wraps at slightly different widths in other fonts, and
 * content can change anywhere between two measured widths, so the neighbours count as well.
 */
export function neededHeight(heights: readonly number[], index: number): number {
  return Math.max(...heights.slice(Math.max(0, index - 1), index + 2));
}

export function frameHeights(slug: string): readonly FrameHeight[] {
  const calculator = MEASURED_LAYOUT.calculators[slug];
  // A new calculator must build before it can be measured. tests/unit/layout.spec.ts fails until it has been.
  if (!calculator) return [{ minWidthPx: FIRST_WIDTH_PX, heightPx: UNMEASURED_HEIGHT_PX }];
  const heights = measuredHeights(calculator);
  const bands: FrameHeight[] = [];
  for (const [i, minWidthPx] of MEASURED_WIDTHS.entries()) {
    const heightPx = neededHeight(heights, i) + FRAME_MARGIN_PX;
    const current = bands.at(-1)?.heightPx;
    if (current === undefined || heightPx > current || current - heightPx >= MIN_BAND_DROP_PX) bands.push({ minWidthPx, heightPx });
  }
  return bands;
}
