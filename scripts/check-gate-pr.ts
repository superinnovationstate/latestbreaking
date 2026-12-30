#!/usr/bin/env node
/**
 * Same-PR Gate-Weakening Ban (AGT-03 / T-62 / C5)
 *
 * Enforces that a single pull request NEVER modifies both gate/governance files
 * and product source files, and that any gate/governance PR carries an explicit
 * `gate-change` (or `stage0-bootstrap`) label for dedicated human-owner review.
 *
 * Runs with `git diff --no-renames` so file renames cannot mask deleted or moved gates.
 * Zero external dependencies — runs in Stage 0 CI without `pnpm install`.
 */
import { execFileSync } from "node:child_process";
import { runCli, UsageError } from "./lib/cli.ts";

export type ChangedFileClass = "gate" | "product" | "other";

const GATE_PREFIXES = [
  "gates/",
  "tests/gates/",
  "tests/integration/",
  "tests/fixtures/",
  "tests/helpers/",
  ".github/workflows/",
  "trust/",
  "step0/",
  "engineering-rules/",
  "ops/compliance/",
  "ops/alerts/",
] as const;

const GATE_EXACT_PATHS: ReadonlySet<string> = new Set([
  "CODEOWNERS",
  ".gitattributes",
  ".npmrc",
  ".nvmrc",
  "ops/branch-protection.json",
  "ops/dependencies.md",
  "ops/expected-grants.sql",
  "ops/secrets.yaml",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "scripts/verify-stage0.mjs",
  "scripts/verify-t53-live.ts",
  "scripts/check-branch-protection.ts",
  "scripts/check-gate-pr.ts",
  "scripts/audit-cf-zone.ts",
  "scripts/pageview-archive.ts",
  "scripts/lib/publicTree.ts",
]);

const SPEC_AMENDMENT_RE = /^SPEC_AMENDMENT_[^/]+\.md$/;
const PRODUCT_PREFIXES = ["packages/", "edge/", "content/", "newsroom/", "scripts/"] as const;

export function classifyChangedFile(rawPath: string): ChangedFileClass {
  const normalized = rawPath.trim().replaceAll("\\", "/").replace(/^\.\//, "");
  if (normalized.length === 0) return "other";
  if (
    GATE_EXACT_PATHS.has(normalized) ||
    SPEC_AMENDMENT_RE.test(normalized) ||
    GATE_PREFIXES.some((prefix) => normalized.startsWith(prefix))
  ) {
    return "gate";
  }
  if (PRODUCT_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    return "product";
  }
  return "other";
}

export interface GatePrEvaluation {
  readonly ok: boolean;
  readonly gateFiles: readonly string[];
  readonly productFiles: readonly string[];
  readonly errors: readonly string[];
}

export function evaluateGatePr(
  changedFiles: readonly string[],
  labels: readonly string[],
): GatePrEvaluation {
  const gateFiles: string[] = [];
  const productFiles: string[] = [];
  for (const file of changedFiles) {
    const kind = classifyChangedFile(file);
    if (kind === "gate") gateFiles.push(file);
    else if (kind === "product") productFiles.push(file);
  }

  const errors: string[] = [];
  if (gateFiles.length > 0 && productFiles.length > 0) {
    errors.push(
      "ERROR (AGT-03 / T-62): PR touches both gate/governance files and product source in the same PR. " +
        "Split gate changes into a dedicated PR labelled 'gate-change' with human owner approval.",
    );
  }

  const labelSet = new Set(labels.map((l) => l.trim()).filter(Boolean));
  if (gateFiles.length > 0 && !labelSet.has("gate-change") && !labelSet.has("stage0-bootstrap")) {
    errors.push(
      "ERROR (AGT-03): PR modifies gate/governance files without the 'gate-change' label.",
    );
  }

  return { ok: errors.length === 0, gateFiles, productFiles, errors };
}

export type GitRunner = (file: string, args: readonly string[], options: { encoding: "utf8" }) => string;

export function listChangedFilesNoRenames(
  baseSha: string,
  headSha: string,
  exec: GitRunner = execFileSync,
): readonly string[] {
  const out = exec("git", ["diff", "--no-renames", "--name-only", baseSha, headSha], {
    encoding: "utf8",
  });
  return out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

const USAGE = `Usage: BASE_SHA=<sha> HEAD_SHA=<sha> [PR_LABELS=label1,label2] node scripts/check-gate-pr.ts`;

if (import.meta.main) {
  await runCli(USAGE, async () => {
    const baseSha = (process.env["BASE_SHA"] ?? "").trim();
    const headSha = (process.env["HEAD_SHA"] ?? "").trim();
    if (!baseSha || !headSha) {
      throw new UsageError("BASE_SHA and HEAD_SHA must be set");
    }
    const labels = (process.env["PR_LABELS"] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const changed = listChangedFilesNoRenames(baseSha, headSha);
    console.log("Changed files:");
    for (const f of changed) console.log(`  ${f}`);
    const result = evaluateGatePr(changed, labels);
    if (!result.ok) {
      for (const err of result.errors) console.error(err);
      if (result.gateFiles.length > 0) console.error(`Gate/governance files: ${result.gateFiles.join(", ")}`);
      if (result.productFiles.length > 0) console.error(`Product source files: ${result.productFiles.join(", ")}`);
      process.exitCode = 1;
      return;
    }
    console.log(
      `AGT-03 check passed (${changed.length} changed files: ${result.gateFiles.length} gate/governance, ${result.productFiles.length} product).`,
    );
  });
}
