/**
 * LatestBreaking ad boot (< 2 KB minified, zero dependencies).
 *
 * Loaded only from inside the first ad region of a signed page (SIG-04 / SIG-05).
 *   - D46: requests start when the curtain opens: first LCP paint, scroll, pointerdown, or 1,100 ms.
 *   - D54: the breakpoint is locked once in [data-apx-bp]; resizing never causes another request.
 *   - T-36: no timed abandonment, no change to a pending unit, no house-card swap.
 *   - T-60: repeats the edge's restricted-data-processing check in the browser.
 */

export {};

declare global {
  interface Window {
    adsbygoogle?: Array<Record<string, unknown>>;
    __lbAdBootRan?: boolean;
  }
  interface Navigator {
    readonly globalPrivacyControl?: boolean;
  }
}

const CURTAIN_CAP_MS = 1100;

function isOutsideUs(): boolean {
  const nav = performance?.getEntriesByType?.("navigation")?.[0] as PerformanceNavigationTiming | undefined;
  const geo = nav?.serverTiming?.find((t) => t.name === "geo");
  return geo !== undefined && geo.description !== "US";
}

function shouldRestrictDataProcessing(): boolean {
  return navigator.globalPrivacyControl === true || /(?:^|;\s*)lb_rdp=1(?:;|$)/.test(document.cookie);
}

/** Desktop viewports under 720px tall get no rail unit (D18), so they lock to their own state. */
function lockBreakpoint(): void {
  const desktop = matchMedia("(min-width:1024px)").matches;
  const tall = matchMedia("(min-height:720px)").matches;
  document.documentElement.setAttribute("data-apx-bp", desktop ? (tall ? "desktop" : "desktop_short") : "mobile");
}

function waitForLcpCurtain(open: () => void): void {
  let opened = false;
  let lcpObserver: PerformanceObserver | undefined;
  const startedAt = performance.now();
  const openOnce = (): void => {
    if (opened) return;
    opened = true;
    lcpObserver?.disconnect();
    open();
  };
  addEventListener("scroll", openOnce, { once: true, passive: true });
  addEventListener("pointerdown", openOnce, { once: true, passive: true });
  if (typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes?.includes("largest-contentful-paint")) {
    lcpObserver = new PerformanceObserver((_entries, observer) => {
      observer.disconnect();
      requestAnimationFrame(openOnce);
    });
    lcpObserver.observe({ type: "largest-contentful-paint", buffered: true });
  }
  // The cap runs on animation frames, so a background tab requests no ads until it is visible.
  const checkCap = (now: number): void => {
    if (opened) return;
    if (now - startedAt >= CURTAIN_CAP_MS) openOnce();
    else requestAnimationFrame(checkCap);
  };
  requestAnimationFrame(checkCap);
}

function requestAds(): void {
  const units = [...document.querySelectorAll<HTMLElement>("ins.adsbygoogle[data-lb-bp]")];
  if (!units.some((u) => u.offsetWidth > 0)) return;
  if (shouldRestrictDataProcessing()) {
    for (const unit of units) unit.setAttribute("data-restrict-data-processing", "1");
  }
  // One push per unit, hidden units included. AdSense hands pushes to units in its own order, and it
  // makes no request for a unit whose class is display:none (answer/9183363). Pushing only once for the
  // visible unit could be spent on the hidden one that comes first in the document.
  const queue = (window.adsbygoogle = window.adsbygoogle ?? []);
  for (let i = 0; i < units.length; i++) queue.push({});
}

if (!window.__lbAdBootRan) {
  window.__lbAdBootRan = true;
  if (!isOutsideUs()) {
    lockBreakpoint();
    waitForLcpCurtain(requestAds);
  }
}
