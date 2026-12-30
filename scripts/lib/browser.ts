/** A real headless Chrome or Edge over the DevTools protocol, with no npm package. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { buildAdFreeCsp, buildCalculatorFrameHeaders } from "../../edge/worker/src/headers.ts";
import { urlPathToR2HtmlKey } from "../../edge/worker/src/index.ts";

const BROWSER_PATHS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

/** Serves a built `dist/` with the Worker's own security headers. */
export function serveDist(distDir: string): Promise<{ readonly origin: string; close(): void }> {
  return new Promise((resolve) => {
    let origin = "";
    const server = http.createServer((req, res) => {
      const { pathname } = new URL(req.url ?? "/", "http://localhost");
      const slug = /^\/tools\/calc\/([a-z0-9-]+)\/frame\.html$/.exec(pathname)?.[1];
      const type = CONTENT_TYPES[path.extname(pathname)];
      const file = slug
        ? path.join(distDir, "html", pathname)
        : type
          ? path.join(distDir, "assets", pathname)
          : path.join(distDir, "html", urlPathToR2HtmlKey(pathname));
      if (!fs.existsSync(file)) {
        res.writeHead(404).end();
        return;
      }
      const headers = slug
        ? Object.fromEntries(buildCalculatorFrameHeaders(slug, origin))
        : type
          ? { "Content-Type": type, "Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin" }
          : { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": buildAdFreeCsp() };
      res.writeHead(200, headers).end(fs.readFileSync(file));
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("No port");
      origin = `http://127.0.0.1:${address.port}`;
      resolve({ origin, close: () => server.close() });
    });
  });
}

interface ProtocolMessage {
  readonly id?: number;
  readonly sessionId?: string;
  readonly method?: string;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly result?: Readonly<Record<string, unknown>>;
  readonly error?: { readonly message: string };
}

export interface ProtocolEvent {
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
  /** Set when the event comes from a frame that runs in its own process. */
  readonly sessionId: string | undefined;
}

/** One browser tab over the DevTools protocol. */
export class Tab {
  readonly consoleErrors: string[] = [];
  /** Called for every protocol event, after the tab has handled it. */
  onEvent: ((event: ProtocolEvent) => void) | undefined;
  private readonly socket: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<number, (message: ProtocolMessage) => void>();
  /** Documents that have finished loading, by loader ID, and the navigation that waits for one of them. */
  private readonly loaded = new Set<string>();
  private onLoaded: () => void = () => undefined;
  /** Stylesheets that did not arrive. Without this, a lost connection looks like a page with bad styles. */
  private readonly missing: string[] = [];

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as ProtocolMessage;
      if (message.id !== undefined) this.pending.get(message.id)?.(message);
      if (message.method === "Page.lifecycleEvent" && message.sessionId === undefined && message.params?.["name"] === "load") {
        this.loaded.add(String(message.params["loaderId"]));
        this.onLoaded();
      }
      if (message.method === "Network.loadingFailed" && message.sessionId === undefined) {
        const { type, errorText, blockedReason } = message.params as { readonly type: string; readonly errorText: string; readonly blockedReason?: string };
        if (type === "Stylesheet" && blockedReason === undefined) this.missing.push(errorText);
      }
      if (message.method === "Log.entryAdded") {
        const entry = message.params?.["entry"] as { readonly level: string; readonly text: string; readonly url?: string };
        if (entry.level === "error") this.consoleErrors.push(`${entry.text} ${entry.url ?? ""}`);
      }
      if (message.method) this.onEvent?.({ method: message.method, params: message.params ?? {}, sessionId: message.sessionId });
    });
  }

  static async open(url: string): Promise<Tab> {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", () => reject(new Error("Cannot reach the browser")), { once: true });
    });
    const tab = new Tab(socket);
    await Promise.all([tab.send("Page.enable"), tab.send("Page.setLifecycleEventsEnabled", { enabled: true }), tab.send("Runtime.enable"), tab.send("Log.enable"), tab.send("Network.enable")]);
    return tab;
  }

  send(method: string, params: Readonly<Record<string, unknown>> = {}, sessionId?: string): Promise<Readonly<Record<string, unknown>>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} got no answer`)), 20_000);
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        this.pending.delete(id);
        if (message.error) reject(new Error(`${method}: ${message.error.message}`));
        else resolve(message.result ?? {});
      });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) }));
    });
  }

  async navigate(url: string): Promise<void> {
    this.missing.length = 0;
    let result = await this.send("Page.navigate", { url });
    // The empty page of a new tab can still be opening, and cancels the first navigation.
    if (result["errorText"] === "net::ERR_ABORTED") result = await this.send("Page.navigate", { url });
    if (result["errorText"]) throw new Error(`${url}: ${String(result["errorText"])}`);
    // Waiting for any load event would also accept the one of the page before.
    const loaderId = String(result["loaderId"]);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${url} did not finish loading`)), 20_000);
      this.onLoaded = () => {
        if (!this.loaded.has(loaderId)) return;
        clearTimeout(timer);
        this.loaded.clear();
        resolve();
      };
      this.onLoaded();
    });
    if (this.missing.length > 0) throw new Error(`${url} loaded without a stylesheet: ${this.missing.join(", ")}`);
  }

  async setViewport(width: number, height: number): Promise<void> {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 1024 });
  }

  /** `sessionId` picks a frame that runs in its own process; without it the code runs in the page. */
  async evaluate(expression: string, sessionId?: string): Promise<unknown> {
    const answer = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (answer["exceptionDetails"]) throw new Error(`In the page: ${JSON.stringify(answer["exceptionDetails"])}`);
    return (answer["result"] as { readonly value?: unknown }).value;
  }

  close(): void {
    this.socket.close();
  }
}

export function findBrowser(): string | undefined {
  return [process.env["CHROME_PATH"], ...BROWSER_PATHS].find((p) => p !== undefined && fs.existsSync(p));
}

export interface Browser {
  readonly version: string;
  newTab(): Promise<Tab>;
  close(): Promise<void>;
}

export async function launchBrowser(): Promise<Browser> {
  const executable = findBrowser();
  if (!executable) throw new Error("No Chrome or Edge found. Set CHROME_PATH");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "lb-browser-"));
  const child = spawn(
    executable,
    ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--disable-extensions", "--hide-scrollbars", "about:blank"],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const endpoint = await new Promise<string>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`The browser did not start: ${output}`)), 30_000);
    child.on("error", reject);
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
      const match = /DevTools listening on ws:\/\/([^/]+)\//.exec(output);
      if (!match) return;
      clearTimeout(timer);
      resolve(`http://${match[1]!}`);
    });
  });
  const version = (await (await fetch(`${endpoint}/json/version`)).json()) as { readonly Browser: string };
  return {
    version: version.Browser,
    newTab: async () => {
      const target = (await (await fetch(`${endpoint}/json/new?about:blank`, { method: "PUT" })).json()) as { readonly webSocketDebuggerUrl: string };
      return Tab.open(target.webSocketDebuggerUrl);
    },
    close: async () => {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await exited;
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    },
  };
}
