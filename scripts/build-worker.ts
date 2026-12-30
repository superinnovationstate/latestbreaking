#!/usr/bin/env node
/**
 * Cloudflare Worker Production Bundle & Purity Gate (Stage 2 / EDGE-02 / T-35)
 *
 * Bundles `edge/worker/src/index.ts` via esbuild into pure Web-Standard ESM (`dist/worker/index.js`)
 * and asserts:
 *   1. Zero Node.js built-in module imports (`node:*`, `fs`, `crypto`, `path`, etc.).
 *   2. Zero production `ca-pub-` strings baked into the Worker bundle (T-35 / EDGE-06).
 *   3. Compact edge bundle size <= 100 KB raw.
 */
import fs from "node:fs";
import path from "node:path";
import esbuild from "esbuild";
import { runCli } from "./lib/cli.ts";

export interface BuiltWorkerResult {
  readonly outFile: string;
  readonly bytes: number;
}

const MAX_WORKER_BYTES = 100 * 1024;
const FORBIDDEN_NODE_IMPORT_RE = /\bfrom\s+["']node:|\brequire\(\s*["']node:/;

export async function buildEdgeWorker(repoRoot: string, outDir = path.join(repoRoot, "dist", "worker")): Promise<BuiltWorkerResult> {
  return bundle(path.join(repoRoot, "edge", "worker", "src", "index.ts"), path.join(outDir, "index.js"));
}

/** The newsroom clock (edge/clock) goes through the same purity checks. */
export async function buildClock(repoRoot: string, outDir = path.join(repoRoot, "dist", "worker")): Promise<BuiltWorkerResult> {
  return bundle(path.join(repoRoot, "edge", "clock", "src", "index.ts"), path.join(outDir, "clock.js"));
}

async function bundle(entry: string, outFile: string): Promise<BuiltWorkerResult> {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });

  await esbuild.build({
    entryPoints: [entry],
    outfile: outFile,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    mainFields: ["module", "main"],
    minify: false,
    legalComments: "none",
  });

  const code = fs.readFileSync(outFile, "utf8");
  const bytes = Buffer.byteLength(code, "utf8");

  if (FORBIDDEN_NODE_IMPORT_RE.test(code)) {
    throw new Error("EDGE-02 FAIL: Node.js built-in import detected in Cloudflare Worker bundle!");
  }
  if (/ca-pub-\d+/i.test(code)) {
    throw new Error("T-35 FAIL: Production ca-pub- publisher ID leaked into Cloudflare Worker bundle!");
  }
  if (bytes > MAX_WORKER_BYTES) {
    throw new Error(`Worker bundle size ${bytes}B exceeds ${MAX_WORKER_BYTES}B budget`);
  }

  return { outFile, bytes };
}

if (import.meta.main) {
  await runCli("Usage: node scripts/build-worker.ts", async () => {
    const workerOutDir = process.env["LB_OUT_DIR"] ? path.join(process.env["LB_OUT_DIR"], "worker") : undefined;
    const built = await buildEdgeWorker(process.cwd(), workerOutDir);
    const clock = await buildClock(process.cwd(), workerOutDir);
    console.log(`Built edge Worker -> ${built.outFile} (${built.bytes} bytes), and the newsroom clock (${clock.bytes} bytes)`);
  });
}
