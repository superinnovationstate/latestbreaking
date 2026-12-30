/** Runs the real, minified ad-boot bundle in a small fake browser with a manual clock. */
import vm from "node:vm";
import { buildAdBootAsset } from "../../packages/calculators/src/build.ts";

const { jsBytes } = await buildAdBootAsset(process.cwd());
const SCRIPT = new vm.Script(jsBytes.toString("utf8"));

export interface FakeUnit {
  readonly visible: boolean;
  readonly attributes: Map<string, string>;
}

export interface AdBootOptions {
  readonly width: number;
  readonly height: number;
  /** In document order. The default is the standard plan: the mobile unit, then the rail. */
  readonly units?: readonly { readonly visible: boolean }[];
  readonly cookie?: string;
  readonly globalPrivacyControl?: boolean;
  readonly geo?: string;
  readonly performanceObserver?: boolean;
}

export interface AdBootRun {
  readonly units: readonly FakeUnit[];
  readonly rootAttributes: ReadonlyMap<string, string>;
  pushes(): number;
  /** Runs one animation frame at `now` milliseconds. */
  frame(now: number): void;
  /** Reports the largest contentful paint. */
  paint(): void;
  fire(event: "scroll" | "pointerdown"): void;
  /** Loads the same script a second time. */
  runAgain(): void;
}

export function runAdBoot(options: AdBootOptions): AdBootRun {
  const desktop = options.width >= 1024;
  const tall = options.height >= 720;
  const units: FakeUnit[] = (options.units ?? [{ visible: !desktop }, { visible: desktop && tall }]).map((u) => ({
    visible: u.visible,
    attributes: new Map(),
  }));
  const rootAttributes = new Map<string, string>();
  const listeners = new Map<string, () => void>();
  let frames: Array<(now: number) => void> = [];
  let onPaint: (() => void) | null = null;

  class FakePerformanceObserver {
    static readonly supportedEntryTypes = ["largest-contentful-paint"];
    private connected = true;
    private readonly callback: (entries: unknown, observer: FakePerformanceObserver) => void;
    constructor(callback: (entries: unknown, observer: FakePerformanceObserver) => void) {
      this.callback = callback;
    }
    observe(): void {
      onPaint = () => {
        if (this.connected) this.callback({}, this);
      };
    }
    disconnect(): void {
      this.connected = false;
    }
  }

  const browser: Record<string, unknown> = {
    navigator: { globalPrivacyControl: options.globalPrivacyControl ?? false },
    performance: {
      now: () => 0,
      getEntriesByType: () => [{ serverTiming: options.geo ? [{ name: "geo", description: options.geo }] : [] }],
    },
    PerformanceObserver: options.performanceObserver === false ? undefined : FakePerformanceObserver,
    matchMedia: (query: string) => ({ matches: query.includes("width") ? desktop : tall }),
    requestAnimationFrame: (callback: (now: number) => void) => frames.push(callback),
    addEventListener: (name: string, callback: () => void) => listeners.set(name, callback),
    document: {
      cookie: options.cookie ?? "",
      documentElement: { setAttribute: (k: string, v: string) => rootAttributes.set(k, v) },
      querySelectorAll: () =>
        units.map((u) => ({
          offsetWidth: u.visible ? 300 : 0,
          setAttribute: (k: string, v: string) => u.attributes.set(k, v),
        })),
    },
  };
  browser["window"] = browser;
  const context = vm.createContext(browser);
  SCRIPT.runInContext(context);

  return {
    units,
    rootAttributes,
    pushes: () => ((browser["adsbygoogle"] as unknown[] | undefined)?.length ?? 0),
    frame(now) {
      const due = frames;
      frames = [];
      for (const callback of due) callback(now);
    },
    paint: () => onPaint?.(),
    fire: (event) => listeners.get(event)?.(),
    runAgain: () => SCRIPT.runInContext(context),
  };
}
