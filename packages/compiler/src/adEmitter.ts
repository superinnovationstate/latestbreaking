/**
 * Branded ad emission (STY-01 / SIG-04 / SIG-05 / T-58).
 * The markup itself is the closed template in packages/contracts/src/adMarkup.ts.
 */
import {
  compiledTemplateValues,
  findAdRegionMismatch,
  renderAdMarkerRegion,
  type AdBootReference,
  type AdSlotSpec,
} from "../../contracts/src/index.ts";
import { assertMintedSignature, stripClosedAdMarkers, type VerifiedSignature } from "../../signing/src/index.ts";

export const MAX_MOBILE_AD_DENSITY = 0.2;
export const MAX_DESKTOP_AD_DENSITY = 0.25;
/** "Advertisements" label line plus its margin, counted as ad height. */
export const AD_LABEL_HEIGHT_PX = 24;

export interface DensityCheckResult {
  readonly mobileRatio: number;
  readonly desktopRatio: number;
}

/** Better Ads density: total labelled ad height over main-content height, per breakpoint. */
export function measureAdDensity(
  slots: readonly AdSlotSpec[],
  mobileContentHeightPx: number,
  desktopContentHeightPx: number,
): DensityCheckResult {
  const ratio = (breakpoint: AdSlotSpec["breakpoint"], contentPx: number): number => {
    const adPx = slots.filter((s) => s.breakpoint === breakpoint).reduce((n, s) => n + s.heightPx + AD_LABEL_HEIGHT_PX, 0);
    return contentPx > 0 ? adPx / contentPx : Number.POSITIVE_INFINITY;
  };
  return { mobileRatio: ratio("mobile", mobileContentHeightPx), desktopRatio: ratio("desktop", desktopContentHeightPx) };
}

export function assertAdDensityWithinBudget(density: DensityCheckResult, urlPath: string): void {
  if (!(density.mobileRatio <= MAX_MOBILE_AD_DENSITY) || !(density.desktopRatio <= MAX_DESKTOP_AD_DENSITY)) {
    throw new Error(
      `T-58 ad density exceeded on ${urlPath}: mobile=${density.mobileRatio.toFixed(3)}, desktop=${density.desktopRatio.toFixed(3)}`,
    );
  }
}

/** Emits one compiled ad region. Only a signature minted by the verifier unlocks it. */
export function emitClosedAdSlot(verified: VerifiedSignature, spec: AdSlotSpec, boot: AdBootReference | null): string {
  assertMintedSignature(verified);
  return renderAdMarkerRegion(spec, verified.channel, compiledTemplateValues(spec, verified.channel), boot);
}

/** T-53 case (5): the finished page holds exactly the planned regions and no other marker text. */
export function assertClosedAdMarkup(
  html: string,
  verified: VerifiedSignature,
  slotPlan: readonly AdSlotSpec[],
  boot: AdBootReference,
): void {
  const { markers, htmlOutsideMarkers } = stripClosedAdMarkers(html);
  const mismatch = findAdRegionMismatch({
    regions: markers,
    slotPlan,
    channel: verified.channel,
    boot,
    valuesFor: (spec) => compiledTemplateValues(spec, verified.channel),
  });
  if (mismatch) throw new Error(`SIG-04 violation on ${verified.urlPath}: ${mismatch}`);
  if (/<!--ad:|adsbygoogle|googlesyndication|data-ad-|__LB_EDGE_/.test(htmlOutsideMarkers)) {
    throw new Error(`SIG-04 violation on ${verified.urlPath}: ad text outside the marker regions`);
  }
}
