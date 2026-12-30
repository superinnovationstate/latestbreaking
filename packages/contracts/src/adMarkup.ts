/**
 * THE CLOSED AD-MARKUP TEMPLATE (SIG-04 / T-53 case (c) / SPEC_AMENDMENT A1, A3)
 *
 * One pure renderer for every byte allowed between `<!--ad:begin …-->` and `<!--ad:end-->`.
 * The compiler emits it, the edge re-renders and compares it before stamping, and live T-53
 * re-renders and compares the served page. Bytes that differ from this template are never ads.
 */
import type { Step0CustomChannel } from "./types.ts";

export interface AdSlotSpec {
  /** Snake-case slot identifier matching ^[a-z][a-z0-9_]{1,39}$ (no hyphens, answer/9183363). */
  readonly slotId: string;
  /** Ad unit base name; `_u` or `_n` is appended from the cohort. */
  readonly unitBase: string;
  readonly breakpoint: "desktop" | "mobile";
  readonly position: "rail_atf" | "below_fold_inline";
  readonly widthPx: number;
  readonly heightPx: number;
}

export interface AdBootReference {
  readonly publicPath: string;
  readonly sriSha384: string;
}

/** Closed slot registry in document order: the article precedes the rail in the DOM. */
export const STANDARD_PAGE_AD_SLOTS: readonly AdSlotSpec[] = Object.freeze([
  { slotId: "mob_in_article_1", unitBase: "mob_mid_1", breakpoint: "mobile", position: "below_fold_inline", widthPx: 320, heightPx: 250 },
  { slotId: "desk_rail_top", unitBase: "rail_top", breakpoint: "desktop", position: "rail_atf", widthPx: 300, heightPx: 250 },
]);

export const EDGE_AD_CLIENT_PLACEHOLDER = "__LB_EDGE_AD_CLIENT__";
export const EDGE_CSP_NONCE_PLACEHOLDER = "__LB_EDGE_CSP_NONCE__";
export const EDGE_RDP_ATTR_PLACEHOLDER = "__LB_EDGE_RDP_ATTR__";
export const RDP_ATTRIBUTE = 'data-restrict-data-processing="1"';
export const NUMERIC_AD_SLOT_ID_RE = /^\d{6,16}$/;

const VALID_SLOT_ID_RE = /^[a-z][a-z0-9_]{1,39}$/;
const VALID_UNIT_BASE_RE = /^[a-z0-9_]{2,60}$/;
const VALID_BOOT_PATH_RE = /^\/assets\/ad-boot\.[0-9a-f]{8}\.js$/;
const VALID_SRI_RE = /^sha384-[A-Za-z0-9+/=]{16,}$/;

export function unitSuffixForChannel(channel: Step0CustomChannel): "_u" | "_n" {
  return channel === "step0_tools" ? "_u" : "_n";
}

export function adUnitName(spec: AdSlotSpec, channel: Step0CustomChannel): string {
  return `${spec.unitBase}${unitSuffixForChannel(channel)}`;
}

/** Uppercase key used by the owner-maintained unit-name to numeric-slot-ID map. */
export function adSlotMapKey(spec: AdSlotSpec, channel: Step0CustomChannel): string {
  return adUnitName(spec, channel).toUpperCase();
}

/** The four values that legitimately differ between the compiled page and a served page. */
export interface AdTemplateValues {
  readonly client: string;
  readonly nonce: string;
  readonly slotId: string;
  /** "" when no restriction applies, otherwise the placeholder or RDP_ATTRIBUTE. */
  readonly rdpAttr: string;
}

export function compiledTemplateValues(spec: AdSlotSpec, channel: Step0CustomChannel): AdTemplateValues {
  return {
    client: EDGE_AD_CLIENT_PLACEHOLDER,
    nonce: EDGE_CSP_NONCE_PLACEHOLDER,
    slotId: `__LB_EDGE_SLOT_${adSlotMapKey(spec, channel)}__`,
    rdpAttr: EDGE_RDP_ATTR_PLACEHOLDER,
  };
}

/**
 * Per-slot CSS (D45). `display:none` sits on the `<ins>` class itself, which is how Google documents
 * hiding a unit without an ad request (answer/9183363). D18: the rail needs a viewport at least 720px
 * tall. D54: once ad-boot sets [data-apx-bp], geometry follows that lock instead of the media query.
 */
function renderSlotCss(spec: AdSlotSpec): string {
  const box = `.lb_ad_box_${spec.slotId}`;
  const slot = `.lb_slot_${spec.slotId}`;
  const media =
    spec.breakpoint === "desktop" ? "(min-width:1024px) and (min-height:720px)" : "(max-width:1023px)";
  const shown = `display:inline-block;width:${spec.widthPx}px;height:${spec.heightPx}px;`;
  const lock = `html[data-apx-bp="${spec.breakpoint}"]`;
  const otherLock = `html[data-apx-bp]:not([data-apx-bp="${spec.breakpoint}"])`;
  const rules = [
    `${box}{display:none;margin:48px 0;padding:0;text-align:center;contain:layout style;}`,
    `${slot}{display:none;}`,
    `.lb_ad_label_${spec.slotId}{font-size:12px;line-height:16px;color:#4b5563;letter-spacing:0.03em;margin:0 0 8px;text-align:center;}`,
    `@media ${media}{${box}{display:block;}${slot}{${shown}}}`,
    `${lock} ${box}{display:block;}${lock} ${slot}{${shown}}`,
    `${otherLock} ${box},${otherLock} ${slot}{display:none;}`,
  ];
  if (spec.position === "below_fold_inline") {
    rules.push(
      `ins.adsbygoogle${slot}[data-ad-status="unfilled"]{display:none !important;}`,
      `${box}:has(ins[data-ad-status="unfilled"]){display:none !important;}`,
    );
  }
  return rules.join("");
}

/** Renders one complete marker region. `boot` is non-null for the page's first region only. */
export function renderAdMarkerRegion(
  spec: AdSlotSpec,
  channel: Step0CustomChannel,
  values: AdTemplateValues,
  boot: AdBootReference | null,
): string {
  if (!VALID_SLOT_ID_RE.test(spec.slotId)) {
    throw new Error(`Invalid ad slotId '${spec.slotId}': must match ${VALID_SLOT_ID_RE.source}`);
  }
  if (!VALID_UNIT_BASE_RE.test(spec.unitBase)) {
    throw new Error(`Invalid ad unitBase '${spec.unitBase}'`);
  }
  if (boot && (!VALID_BOOT_PATH_RE.test(boot.publicPath) || !VALID_SRI_RE.test(boot.sriSha384))) {
    throw new Error(`Invalid ad-boot reference '${boot.publicPath}'`);
  }
  const unit = adUnitName(spec, channel);
  const rdp = values.rdpAttr === "" ? "" : ` ${values.rdpAttr}`;
  const scripts = boot
    ? `<script async nonce="${values.nonce}" src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${values.client}" crossorigin="anonymous"></script>` +
      `<script defer nonce="${values.nonce}" src="${boot.publicPath}" integrity="${boot.sriSha384}" crossorigin="anonymous"></script>`
    : "";
  return [
    `<!--ad:begin slot=${spec.slotId} unit=${unit} channel=${channel}-->`,
    `<style nonce="${values.nonce}">${renderSlotCss(spec)}</style>`,
    `<aside class="lb_ad_box_${spec.slotId}" aria-label="Advertisements" data-lb-ad-slot="${spec.slotId}" data-lb-ad-unit="${unit}">`,
    `<div class="lb_ad_label_${spec.slotId}">Advertisements</div>`,
    `<ins class="adsbygoogle lb_slot_${spec.slotId}" data-ad-client="${values.client}" data-ad-slot="${values.slotId}" data-lb-bp="${spec.breakpoint}"${rdp}></ins>`,
    `</aside>`,
    scripts,
    `<!--ad:end-->`,
  ].join("");
}

// The marker grammar. One parser serves the compiler, the canonical hasher and the edge.

export class AdMarkerGrammarError extends Error {
  readonly code:
    | "UNCLOSED_MARKER"
    | "STRAY_END_MARKER"
    | "NESTED_BEGIN_MARKER"
    | "MALFORMED_BEGIN_MARKER";

  constructor(code: AdMarkerGrammarError["code"], message: string) {
    super(message);
    this.name = "AdMarkerGrammarError";
    this.code = code;
  }
}

export interface ParsedAdMarker {
  readonly slot: string;
  readonly unit: string;
  readonly channel: Step0CustomChannel;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly innerHtml: string;
  /** The whole region, begin and end markers included. */
  readonly regionHtml: string;
}

export interface StrippedHtmlResult {
  readonly htmlOutsideMarkers: string;
  readonly markers: readonly ParsedAdMarker[];
}

const BEGIN_PREFIX = "<!--ad:begin";
const END_MARKER = "<!--ad:end-->";
const STRICT_BEGIN_RE =
  /^<!--ad:begin slot=([a-z][a-z0-9_]{1,39}) unit=([a-z0-9_]{2,64}) channel=(step0_tools|step0_news)-->$/;

/**
 * Parses and strips balanced, non-nested closed ad markers (SIG-04 / T-53).
 * Throws AdMarkerGrammarError on any malformed, nested, stray, or unclosed marker (smuggling defense).
 */
export function stripClosedAdMarkers(html: string): StrippedHtmlResult {
  const markers: ParsedAdMarker[] = [];
  const outsideChunks: string[] = [];
  let cursor = 0;

  while (cursor < html.length) {
    const nextBegin = html.indexOf(BEGIN_PREFIX, cursor);
    const nextEnd = html.indexOf(END_MARKER, cursor);

    if (nextEnd !== -1 && (nextBegin === -1 || nextEnd < nextBegin)) {
      throw new AdMarkerGrammarError(
        "STRAY_END_MARKER",
        `Stray ${END_MARKER} encountered at offset ${nextEnd} without matching ${BEGIN_PREFIX}`,
      );
    }

    if (nextBegin === -1) {
      outsideChunks.push(html.slice(cursor));
      break;
    }

    outsideChunks.push(html.slice(cursor, nextBegin));

    const openTagEnd = html.indexOf("-->", nextBegin);
    if (openTagEnd === -1) {
      throw new AdMarkerGrammarError(
        "MALFORMED_BEGIN_MARKER",
        `Unclosed comment in ${BEGIN_PREFIX} at offset ${nextBegin}`,
      );
    }

    const openTag = html.slice(nextBegin, openTagEnd + 3);
    const match = STRICT_BEGIN_RE.exec(openTag);
    if (!match) {
      throw new AdMarkerGrammarError(
        "MALFORMED_BEGIN_MARKER",
        `Malformed ad marker opening tag at offset ${nextBegin}: ${openTag}`,
      );
    }

    const contentStart = openTagEnd + 3;
    const closeIdx = html.indexOf(END_MARKER, contentStart);
    if (closeIdx === -1) {
      throw new AdMarkerGrammarError(
        "UNCLOSED_MARKER",
        `Unclosed ad marker starting at offset ${nextBegin} (missing ${END_MARKER})`,
      );
    }

    const nestedBegin = html.indexOf(BEGIN_PREFIX, contentStart);
    if (nestedBegin !== -1 && nestedBegin < closeIdx) {
      throw new AdMarkerGrammarError(
        "NESTED_BEGIN_MARKER",
        `Nested ${BEGIN_PREFIX} detected at offset ${nestedBegin} inside open marker from ${nextBegin}`,
      );
    }

    const endIndex = closeIdx + END_MARKER.length;
    markers.push({
      slot: match[1]!,
      unit: match[2]!,
      channel: match[3] as Step0CustomChannel,
      startIndex: nextBegin,
      endIndex,
      innerHtml: html.slice(contentStart, closeIdx),
      regionHtml: html.slice(nextBegin, endIndex),
    });

    cursor = endIndex;
  }

  return {
    htmlOutsideMarkers: outsideChunks.join(""),
    markers,
  };
}

/**
 * T-53 (b) and (c): the regions must be exactly the slot plan, in order, byte for byte.
 * Returns the first problem found, or null when every region matches.
 */
export function findAdRegionMismatch(params: {
  readonly regions: readonly ParsedAdMarker[];
  readonly slotPlan: readonly AdSlotSpec[];
  readonly channel: Step0CustomChannel;
  readonly boot: AdBootReference | null;
  readonly valuesFor: (spec: AdSlotSpec) => AdTemplateValues | null;
}): string | null {
  if (params.regions.length !== params.slotPlan.length) {
    return `expected ${params.slotPlan.length} ad regions, found ${params.regions.length}`;
  }
  for (const [i, spec] of params.slotPlan.entries()) {
    const region = params.regions[i]!;
    if (region.slot !== spec.slotId) return `region ${i + 1} is slot '${region.slot}', expected '${spec.slotId}'`;
    if (region.channel !== params.channel) return `slot '${spec.slotId}' is on channel '${region.channel}', expected '${params.channel}'`;
    const values = params.valuesFor(spec);
    if (!values) return `slot '${spec.slotId}' has no resolvable template values`;
    if (region.regionHtml !== renderAdMarkerRegion(spec, params.channel, values, i === 0 ? params.boot : null)) {
      return `slot '${spec.slotId}' differs from the closed ad template`;
    }
  }
  return null;
}
