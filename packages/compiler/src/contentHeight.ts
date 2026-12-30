/**
 * Conservative content-height estimates (T-58 / D34).
 *
 * The ad density budget and the mobile ad position both depend on real page length, so they are computed
 * from the page itself. Every constant is chosen to under-estimate: the rendered page is always taller.
 */
import { assertNever, type ContentBlock, type PageSourceDocument } from "../../contracts/src/index.ts";

export type Viewport = "mobile" | "desktop";

/**
 * Characters that fit on one 16px line: more than a real line holds, so line counts come out low.
 * The mobile ad unit shows up to 1,023px, where the single column is wider than the desktop one, so
 * "mobile" is sized for that widest case. Checked in Chrome from 320px to 1,920px.
 */
const CHARS_PER_LINE: Readonly<Record<Viewport, number>> = { mobile: 150, desktop: 118 };
const LINE_PX = 25;
/** The rail layout and the desktop ad unit start here. */
const DESKTOP_MIN_WIDTH_PX = 1024;

function textPx(text: string, viewport: Viewport, linePx = LINE_PX): number {
  return Math.max(1, Math.ceil(text.length / CHARS_PER_LINE[viewport])) * linePx;
}

export function estimateBlockHeightPx(block: ContentBlock, viewport: Viewport): number {
  switch (block.kind) {
    case "paragraph":
      return textPx(block.text, viewport) + 16;
    case "heading":
      return textPx(block.text, viewport) + 24;
    case "table":
      return 24 + (block.rows.length + 1) * 38;
    case "list":
      return block.items.reduce((n, i) => n + textPx(i, viewport), 0) + 16;
    case "link_list":
      return block.items.reduce((n, i) => n + textPx(`${i.label} ${i.note ?? ""}`, viewport), 0) + 16;
    case "cohort_links":
      return (2 + Object.values(block.highlights ?? {}).flat().length) * LINE_PX + 16;
    case "formula":
      return textPx(block.expression, viewport, 20) + textPx(block.notes, viewport, 20) + 40;
    case "callout":
      return textPx(block.body, viewport) + 60;
    case "quote":
      return textPx(block.text, viewport) + 60;
    default:
      return assertNever(block);
  }
}

/** Lower bound on the height of `<main>`, given the article blocks actually rendered. */
export function estimateMainHeightPx(page: PageSourceDocument, blocks: readonly ContentBlock[], viewport: Viewport): number {
  const frames = (page.calculator?.frameHeightsPx ?? [])
    .filter((f) => (f.minWidthPx >= DESKTOP_MIN_WIDTH_PX) === (viewport === "desktop"))
    .map((f) => f.heightPx);
  const calculator = page.calculator
    ? (frames.length > 0 ? Math.min(...frames) : 0) + 80 + (page.calculator.fallbackRows.length + 1) * 38
    : 0;
  const header = textPx(page.title, viewport, 34) + textPx(page.leadSummary, viewport) + 130;
  const sources = page.sources.length > 0 ? 90 + page.sources.length * 24 : 0;
  return header + calculator + sources + blocks.reduce((n, b) => n + estimateBlockHeightPx(b, viewport), 0);
}
