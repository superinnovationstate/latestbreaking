/**
 * Edge ad stamping (SIG-04 / SPEC_AMENDMENT A3 and A7).
 *
 * The compiled regions must equal the closed template byte for byte. They are then re-rendered from that
 * template with this request's values, so nothing from the stored region is ever copied into an ad page.
 */
import {
  adSlotMapKey,
  compiledTemplateValues,
  findAdRegionMismatch,
  NUMERIC_AD_SLOT_ID_RE,
  RDP_ATTRIBUTE,
  renderAdMarkerRegion,
  STANDARD_PAGE_AD_SLOTS,
  stripClosedAdMarkers,
  type AdBootReference,
} from "../../../packages/contracts/src/adMarkup.ts";
import type { Step0CustomChannel } from "../../../packages/contracts/src/types.ts";
import { VALID_CSP_NONCE_RE, VALID_PUBLISHER_ID_RE } from "./headers.ts";

export interface StampAdMarkersOptions {
  readonly publisherId: string;
  readonly cspNonce: string;
  readonly restrictDataProcessing: boolean;
  /** Uppercase unit name to numeric AdSense slot ID. A missing unit refuses the whole page. */
  readonly slotIdMap: Readonly<Record<string, string>>;
  readonly channel: Step0CustomChannel;
  readonly boot: AdBootReference;
}

export type StampResult =
  | { readonly kind: "stamped"; readonly html: string }
  | { readonly kind: "refused"; readonly reason: string };

export function stampMonetizedAdMarkers(html: string, options: StampAdMarkersOptions): StampResult {
  const refuse = (reason: string): StampResult => ({ kind: "refused", reason });
  if (!VALID_PUBLISHER_ID_RE.test(options.publisherId)) return refuse("invalid publisher ID");
  if (!VALID_CSP_NONCE_RE.test(options.cspNonce)) return refuse("invalid nonce");

  let markers;
  try {
    ({ markers } = stripClosedAdMarkers(html));
  } catch (err) {
    return refuse(err instanceof Error ? err.message : "malformed ad markers");
  }
  const mismatch = findAdRegionMismatch({
    regions: markers,
    slotPlan: STANDARD_PAGE_AD_SLOTS,
    channel: options.channel,
    boot: options.boot,
    valuesFor: (spec) => compiledTemplateValues(spec, options.channel),
  });
  if (mismatch) return refuse(mismatch);

  const out: string[] = [];
  let cursor = 0;
  for (const [i, spec] of STANDARD_PAGE_AD_SLOTS.entries()) {
    const key = adSlotMapKey(spec, options.channel);
    const slotId = Object.hasOwn(options.slotIdMap, key) ? options.slotIdMap[key] : undefined;
    if (!slotId || !NUMERIC_AD_SLOT_ID_RE.test(slotId)) return refuse(`no AdSense slot ID configured for ${key}`);
    const region = markers[i]!;
    out.push(
      html.slice(cursor, region.startIndex),
      renderAdMarkerRegion(
        spec,
        options.channel,
        {
          client: options.publisherId,
          nonce: options.cspNonce,
          slotId,
          rdpAttr: options.restrictDataProcessing ? RDP_ATTRIBUTE : "",
        },
        i === 0 ? options.boot : null,
      ),
    );
    cursor = region.endIndex;
  }
  out.push(html.slice(cursor));
  return { kind: "stamped", html: out.join("") };
}

/** Removes every ad region. Malformed markers cannot be removed safely, so the caller gets null. */
export function stripAllAdMarkers(html: string): string | null {
  try {
    return stripClosedAdMarkers(html).htmlOutsideMarkers;
  } catch {
    return null;
  }
}

/** The passive AdSense site-verification tag, wrapped in its own marker so the R3.0 hash ignores it. */
export function passiveVerificationRegion(publisherId: string): string {
  return `<!--ad:begin slot=adsense_verify unit=site_verify channel=step0_tools--><meta name="google-adsense-account" content="${publisherId}"><!--ad:end-->`;
}

/**
 * Adds the verification tag before `</head>` (A7 / HIGH-02): no script, no cookie, safe for non-US
 * visitors. Omitted when no valid publisher ID is configured (staging, T-35).
 */
export function injectPassiveVerificationMarker(html: string, publisherId: string | undefined): string {
  if (!publisherId || !VALID_PUBLISHER_ID_RE.test(publisherId)) return html;
  const headClose = html.indexOf("</head>");
  if (headClose === -1) return html;
  return `${html.slice(0, headClose)}${passiveVerificationRegion(publisherId)}${html.slice(headClose)}`;
}
