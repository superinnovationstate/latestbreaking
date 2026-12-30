#!/usr/bin/env node
/**
 * Stage 0 Zero-Dependency Governance, Schema & Cryptographic Invariant Verifier
 * Enforces: TEST-01, T-01, T-62, SIG-03, SEC-08, SUP-02, SUP-05, SUP-06, OPS-01, AGT-02, AGT-04, R3.13, R3.15, CRIT-03 (SSHSIG FIDO UP+UV).
 */
import fs from "node:fs";
import path from "node:path";
import {
  findPreregistrationProblem,
  loadVerifiedKeyRegistry,
  parseKeyRegistryDocument,
  parseOwnerRootPin,
} from "../packages/compiler/src/trustStore.ts";
import { parseUtcTimestamp } from "../packages/contracts/src/types.ts";
import { computeRawSha256Hex } from "../packages/signing/canonical.ts";
import { parseSshSigFidoFlags } from "../packages/signing/src/sshsig.ts";
import { checkPublicTree } from "./lib/publicTree.ts";

const rawArgs = process.argv.slice(2);
const args = new Set(rawArgs);
const rootArg = rawArgs.find((a) => a.startsWith("--root="))?.slice("--root=".length) ?? null;
const CUSTOM_ROOT = rootArg !== null;
const ROOT = rootArg ? path.resolve(rootArg) : process.cwd();
const IS_CI = args.has("--ci");
const VERIFY_SIGS = args.has("--verify-signatures");
const onlyArg = rawArgs.find((a) => a.startsWith("--only="))?.slice("--only=".length)?.toLowerCase() ?? null;

const errors = [];
const warnings = [];
const passed = [];
let failedChecks = 0;

let failures = [];

/** Runs one check to the end and reports every failure in it, not only the first. */
function check(name, fn) {
  if (onlyArg && !name.toLowerCase().includes(onlyArg)) {
    return;
  }
  failures = [];
  try {
    fn();
  } catch (err) {
    failures.push(err instanceof Error ? err.message : String(err));
  }
  if (failures.length === 0) {
    passed.push(name);
    return;
  }
  failedChecks++;
  errors.push(...[...new Set(failures)].map((message) => `[FAIL] ${name}: ${message}`));
}

/** Records a failure and carries on. Returns the condition, so dependent steps can be skipped. */
function assert(cond, msg) {
  if (!cond) failures.push(msg);
  return Boolean(cond);
}

/** For a missing input that the rest of the check needs: records the failure and stops the check. */
function must(cond, msg) {
  if (!cond) throw new Error(msg);
}

function readJsonAllowComments(relPath) {
  const full = path.join(ROOT, relPath);
  must(fs.existsSync(full), `Missing required file: ${relPath}`);
  const raw = fs.readFileSync(full, "utf8");
  const stripped = raw
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
  return JSON.parse(stripped);
}

function sha256File(relPath) {
  const full = path.join(ROOT, relPath);
  must(fs.existsSync(full), `Missing file for hash: ${relPath}`);
  return computeRawSha256Hex(fs.readFileSync(full));
}

function escapeRe(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function allowedWorkflowEnvs(store) {
  if (store === "github-repository-secret") return { repoWide: true, envs: new Set() };
  const match = /^github-environment:([^\n+]+)/.exec(store);
  if (!match) return { repoWide: false, envs: new Set() };
  const raw = match[1].split(", then ")[0];
  return {
    repoWide: false,
    envs: new Set(raw.split(",").map((e) => e.trim()).filter(Boolean)),
  };
}

/** Extracts top-level job blocks under `jobs:` in a GitHub Actions workflow YAML. */
function parseWorkflowJobs(content) {
  const normalized = content.replaceAll("\r\n", "\n");
  const jobsIdx = normalized.search(/^jobs:\s*$/m);
  if (jobsIdx === -1) return [];
  const afterJobs = normalized.slice(jobsIdx).replace(/^jobs:\s*\n/, "");
  const lines = afterJobs.split("\n");
  const jobs = [];
  let current = null;
  for (const line of lines) {
    if (/^\S/.test(line) && !line.startsWith("#")) break;
    const jobMatch = /^  ([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (jobMatch) {
      if (current) jobs.push(current);
      current = { id: jobMatch[1], lines: [] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) jobs.push(current);
  return jobs.map((job) => {
    const body = job.lines.join("\n");
    const nameMatch = /^    name:\s*(.+?)\s*$/m.exec(body);
    const envMatch = /^    environment:\s*(.+?)\s*$/m.exec(body);
    const hasMatrix = /^    strategy:\s*$/m.test(body) && /^      matrix:\s*$/m.test(body);
    const usesReusable = /^    uses:\s*(\S+)/m.test(body);
    const stepBlocks = body.split(/\n(?=      - )/).slice(1);
    return {
      id: job.id,
      name: nameMatch ? nameMatch[1].replace(/^['"]|['"]$/g, "") : job.id,
      environment: envMatch ? envMatch[1].replace(/^['"]|['"]$/g, "") : null,
      hasMatrix,
      usesReusable,
      body,
      stepBlocks,
    };
  });
}

/** Returns true if a workflow triggers on pull_request targeting main (or all branches). */
function triggersOnPullRequestToMain(content) {
  const normalized = content.replaceAll("\r\n", "\n");
  const onMatch = /^on:\s*\n((?:[ \t].*\n|\n)*)/m.exec(normalized);
  if (!onMatch) return false;
  const onBlock = onMatch[1];
  const prMatch = /^  pull_request:\s*(?:\n((?:    .*\n?)*))?/m.exec(onBlock);
  if (!prMatch) return false;
  const prBody = prMatch[1] ?? "";
  if (!/branches:/m.test(prBody)) return true;
  return /\bmain\b/.test(prBody);
}

// 1. Toolchain & Supply-Chain Policy (T-01, SUP-02, SUP-06)
check("toolchain-and-supply-chain (T-01 / SUP-02 / SUP-06)", () => {
  const pkg = readJsonAllowComments("package.json");
  assert(pkg.engines?.node === ">=26.15.1", `package.json engines.node must be >=26.15.1, got ${pkg.engines?.node}`);
  assert(pkg.packageManager === "pnpm@10.33.2", `package.json packageManager must pin pnpm@10.33.2, got ${pkg.packageManager}`);
  assert(
    Array.isArray(pkg.pnpm?.onlyBuiltDependencies) && pkg.pnpm.onlyBuiltDependencies.length === 0,
    "package.json pnpm.onlyBuiltDependencies must be [] (SUP-02)",
  );
  const nvmrc = fs.readFileSync(path.join(ROOT, ".nvmrc"), "utf8").trim();
  assert(nvmrc === "26.15.1", `.nvmrc must pin 26.15.1, got ${nvmrc}`);

  const npmrc = fs.readFileSync(path.join(ROOT, ".npmrc"), "utf8");
  assert(npmrc.includes("ignore-scripts=true"), ".npmrc missing ignore-scripts=true");
  assert(npmrc.includes("strict-dep-builds=true"), ".npmrc missing strict-dep-builds=true");
  assert(npmrc.includes("minimum-release-age="), ".npmrc missing minimum-release-age");
  assert(npmrc.includes("frozen-lockfile=true"), ".npmrc missing frozen-lockfile=true");
  assert(npmrc.includes("save-exact=true"), ".npmrc missing save-exact=true");

  const deps = Object.keys(pkg.dependencies ?? {});
  const devDeps = pkg.devDependencies ?? {};
  assert(deps.length === 0, `Root package.json must have 0 runtime dependencies (SIG-08), found: ${deps.join(", ")}`);
  const depLedger = fs.readFileSync(path.join(ROOT, "ops/dependencies.md"), "utf8");
  for (const [d, ver] of Object.entries(devDeps)) {
    const rowRe = new RegExp(`^\\|\\s*\`${escapeRe(d)}\`\\s*\\|\\s*\`${escapeRe(String(ver))}\`[^\\n]*\\*\\*Active`, "m");
    assert(
      rowRe.test(depLedger),
      `Dependency '${d}@${ver}' in package.json lacks an Active human-approved exact-version row in ops/dependencies.md (SUP-06)`,
    );
  }
  const activeDevRows = [...depLedger.matchAll(/^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`[^|\n]*\|\s*devDependency\b[^\n]*\*\*Active/gm)];
  for (const [, ledgerName, ledgerVer] of activeDevRows) {
    assert(
      Object.hasOwn(devDeps, ledgerName) && devDeps[ledgerName] === ledgerVer,
      `ops/dependencies.md lists Active devDependency '${ledgerName}@${ledgerVer}' not matching package.json (SUP-06)`,
    );
  }

  if (assert(fs.existsSync(path.join(ROOT, "step0/uv.lock")), "Missing step0/uv.lock (F21)")) {
    const uvLock = fs.readFileSync(path.join(ROOT, "step0/uv.lock"), "utf8");
    const numpyMatch = /name = "numpy"\r?\nversion = "([^"]+)"/.exec(uvLock);
    if (assert(numpyMatch !== null, "step0/uv.lock missing pinned numpy version")) {
      const numpyVer = numpyMatch[1];
      const pyRowRe = new RegExp(`^\\|\\s*\`numpy\`\\s*\\|\\s*\`${escapeRe(numpyVer)}\`[^\\n]*\\*\\*Active`, "m");
      assert(pyRowRe.test(depLedger), `ops/dependencies.md missing Active row for numpy@${numpyVer} pinned in step0/uv.lock`);
    }
  }

  const [maj, min, pat] = process.versions.node.split(".").map(Number);
  const meetsFloor = maj > 26 || (maj === 26 && (min > 15 || (min === 15 && pat >= 1)));
  if (!meetsFloor) {
    assert(!IS_CI, `CI Node.js ${process.versions.node} below required floor >=26.15.1 (CVE-2026-143945)`);
    if (!IS_CI) warnings.push(`Local Node.js is v${process.versions.node}; CI enforces >=26.15.1 LTS (CVE-2026-143945). Upgrade workstation Node before Stage 1.`);
  }
});

// 2. Authoritative Gate Registry (TEST-01 / F12)
check("gates-registry (TEST-01 / F12)", () => {
  const schema = readJsonAllowComments("gates/registry.schema.json");
  const reg = readJsonAllowComments("gates/registry.yaml");

  // Validate root object against gates/registry.schema.json
  const rootAllowed = new Set(Object.keys(schema.properties));
  for (const reqKey of schema.required) {
    assert(Object.hasOwn(reg, reqKey), `gates/registry.yaml missing required root key '${reqKey}'`);
  }
  for (const key of Object.keys(reg)) {
    assert(rootAllowed.has(key), `gates/registry.yaml has unknown root key '${key}'`);
  }
  assert(reg.schema_version === schema.properties.schema_version.const, "schema_version mismatch");
  assert(
    typeof reg.updated_at === "string" && new RegExp(schema.properties.updated_at.pattern).test(reg.updated_at),
    `gates/registry.yaml updated_at fails schema pattern: ${reg.updated_at}`,
  );
  assert(
    typeof reg.precedence_doc === "string" && reg.precedence_doc.length > 0 && fs.existsSync(path.join(ROOT, reg.precedence_doc)),
    `gates/registry.yaml precedence_doc missing on disk: ${reg.precedence_doc}`,
  );
  assert(Array.isArray(reg.gates) && reg.gates.length >= schema.properties.gates.minItems, "gates array too small");
  assert(Array.isArray(reg.engineering_rules) && reg.engineering_rules.length >= 60, "engineering_rules array incomplete");

  const gateItemSchema = schema.properties.gates.items;
  const gateAllowed = new Set(Object.keys(gateItemSchema.properties));
  const gateIdRe = new RegExp(gateItemSchema.properties.id.pattern);
  const ruleItemSchema = schema.properties.engineering_rules.items;
  const ruleAllowed = new Set(Object.keys(ruleItemSchema.properties));
  const ruleIdRe = new RegExp(ruleItemSchema.properties.id.pattern);

  const { scripts } = readJsonAllowComments("package.json");
  const mutantsFile = "gates/mutants/mutants.json";
  const mutants = assert(fs.existsSync(path.join(ROOT, mutantsFile)), `Missing required file: ${mutantsFile}`)
    ? readJsonAllowComments(mutantsFile).mutants
    : [];
  const seenGateIds = new Set();
  const requiredGates = ["T-01", "T-02", "T-04", "T-20", "T-22", "T-25", "T-32", "T-34", "T-35", "T-36", "T-37", "T-41", "T-51", "T-53", "T-55", "T-57", "T-58", "T-59", "T-60", "T-61", "T-62", "T-63"];
  for (const g of reg.gates) {
    for (const reqKey of gateItemSchema.required) {
      assert(Object.hasOwn(g, reqKey), `Gate ${g.id ?? "<unknown>"} missing required key '${reqKey}'`);
    }
    for (const key of Object.keys(g)) {
      assert(gateAllowed.has(key), `Gate ${g.id ?? "<unknown>"} has unknown key '${key}'`);
    }
    assert(typeof g.id === "string" && gateIdRe.test(g.id), `Invalid gate id: ${g.id}`);
    assert(!seenGateIds.has(g.id), `Duplicate gate id: ${g.id}`);
    seenGateIds.add(g.id);
    assert(gateItemSchema.properties.status.enum.includes(g.status), `Invalid status on ${g.id}`);
    assert(gateItemSchema.properties.tier.enum.includes(g.tier), `Invalid tier on ${g.id}: ${g.tier}`);
    assert(gateItemSchema.properties.stage.enum.includes(g.stage), `Invalid stage on ${g.id}: ${g.stage}`);
    assert(typeof g.defined_by === "string" && g.defined_by.length > 0, `Missing defined_by on ${g.id}`);
    assert(typeof g.owner === "string" && g.owner.length > 0, `Missing owner on ${g.id}`);
    assert(typeof g.mutants_required === "boolean", `mutants_required must be boolean on ${g.id}`);
    assert(typeof g.pass_criterion === "string" && g.pass_criterion.length >= 5, `Missing pass_criterion on ${g.id}`);
    assert(g.command === null || g.command === undefined || typeof g.command === "string", `Invalid command type on ${g.id}`);
    assert(g.test_path === null || g.test_path === undefined || typeof g.test_path === "string", `Invalid test_path type on ${g.id}`);
    assert(g.notes === undefined || typeof g.notes === "string", `Invalid notes type on ${g.id}`);
    if (g.status !== "active") continue;
    // An active gate must have an executable command, exist, name itself, contain tests, and run in package.json.
    if (assert(typeof g.command === "string" && g.command.trim().length > 0, `Active gate ${g.id} has no command`)) {
      for (const [, scriptName] of g.command.matchAll(/\bpnpm run ([A-Za-z0-9:_-]+)/g)) {
        assert(Object.hasOwn(scripts, scriptName), `Active gate ${g.id} references missing package.json script '${scriptName}'`);
      }
      for (const [, scriptPath] of g.command.matchAll(/\bnode ([A-Za-z0-9_./-]+\.(?:mjs|ts|js))\b/g)) {
        assert(fs.existsSync(path.join(ROOT, scriptPath)), `Active gate ${g.id} references missing node script '${scriptPath}'`);
      }
    }
    const hasTest = assert(
      typeof g.test_path === "string" && fs.existsSync(path.join(ROOT, g.test_path)),
      `Active gate ${g.id} has no test file`,
    );
    if (hasTest && g.test_path.startsWith("tests/gates/")) {
      const source = fs.readFileSync(path.join(ROOT, g.test_path), "utf8");
      assert(new RegExp(`describe\\("Gate ${g.id} `).test(source), `${g.test_path} does not describe Gate ${g.id}`);
      assert(/\bit\(/.test(source), `${g.test_path} contains no tests`);
      assert(!/\b(?:it|describe|test)\.(?:skip|todo|only)\b/.test(source), `${g.test_path} skips tests`);
      assert(scripts["gates:stage1"].includes(g.test_path), `gates:stage1 does not run ${g.test_path}`);
    }
    if (g.mutants_required) {
      assert(mutants.some((m) => m.gate === g.id), `Active gate ${g.id} has no mutant in gates/mutants/mutants.json`);
    }
  }
  // A spec file that no script runs or that skips tests protects nothing.
  const testScripts = [scripts["test:unit"], scripts["test:e2e"], scripts["gates:stage1"]].join(" ").split(/\s+/);
  const specFiles = ["packages", "edge", "tests"].flatMap((dir) =>
    fs.existsSync(path.join(ROOT, dir))
      ? fs
          .readdirSync(path.join(ROOT, dir), { recursive: true })
          .map((f) => `${dir}/${String(f).replaceAll("\\", "/")}`)
          .filter((f) => f.endsWith(".spec.ts") && !f.includes("node_modules/"))
      : [],
  );
  if (!CUSTOM_ROOT) {
    assert(specFiles.length >= 30, `Expected at least 30 spec files, found ${specFiles.length}`);
  }
  for (const f of specFiles) {
    assert(testScripts.includes(f), `No package.json test script runs ${f}`);
    const specSource = fs.readFileSync(path.join(ROOT, f), "utf8");
    assert(!/\b(?:it|describe|test)\.(?:skip|todo|only)\b/.test(specSource), `${f} skips or isolates tests (.skip/.todo/.only)`);
  }
  for (const [script, steps] of [
    ["verify:checks", ["verify:stage0", "typecheck", "build:site", "build:worker", "test:unit", "test:e2e", "gates:stage1"]],
    ["verify:all", ["verify:checks", "gates:mutants", "gates:sweep"]],
  ]) {
    for (const step of steps) assert(scripts[script].includes(`pnpm run ${step}`), `${script} does not run ${step}`);
  }
  for (const reqId of requiredGates) {
    assert(seenGateIds.has(reqId), `Missing required active gate in registry: ${reqId}`);
  }
  const seenRuleIds = new Set();
  for (const r of reg.engineering_rules) {
    for (const reqKey of ruleItemSchema.required) {
      assert(Object.hasOwn(r, reqKey), `Rule ${r.id ?? "<unknown>"} missing required key '${reqKey}'`);
    }
    for (const key of Object.keys(r)) {
      assert(ruleAllowed.has(key), `Rule ${r.id ?? "<unknown>"} has unknown key '${key}'`);
    }
    assert(typeof r.id === "string" && ruleIdRe.test(r.id), `Invalid rule id in registry: ${r.id}`);
    assert(!seenRuleIds.has(r.id), `Duplicate engineering rule id in registry: ${r.id}`);
    seenRuleIds.add(r.id);
    assert(ruleItemSchema.properties.family.enum.includes(r.family), `Invalid family on rule ${r.id}: ${r.family}`);
    assert(typeof r.id === "string" && r.id.startsWith(`${r.family}-`), `Rule ${r.id} family '${r.family}' does not match id prefix`);
    assert(ruleItemSchema.properties.status.enum.includes(r.status), `Invalid status on rule ${r.id}: ${r.status}`);
    assert(ruleItemSchema.properties.stage.enum.includes(r.stage), `Invalid stage on rule ${r.id}: ${r.stage}`);
    assert(typeof r.enforced_by === "string" && r.enforced_by.length >= 3, `Rule ${r.id} missing enforced_by`);
    assert(fs.existsSync(path.join(ROOT, r.source_file)), `Rule ${r.id} points to missing source_file: ${r.source_file}`);
  }
  const requiredRules = [
    ...Array.from({ length: 9 }, (_, i) => `SEC-0${i + 1}`),
    ...Array.from({ length: 9 }, (_, i) => `SIG-0${i + 1}`),
    "SIG-10",
    ...Array.from({ length: 7 }, (_, i) => `SUP-0${i + 1}`),
    ...Array.from({ length: 8 }, (_, i) => `AGT-0${i + 1}`),
    ...Array.from({ length: 3 }, (_, i) => `TEST-0${i + 1}`),
    ...Array.from({ length: 5 }, (_, i) => `OPS-0${i + 1}`),
    ...Array.from({ length: 6 }, (_, i) => `EDGE-0${i + 1}`),
    "DATA-05",
    "DATA-06",
  ];
  for (const ruleId of requiredRules) {
    assert(seenRuleIds.has(ruleId), `Missing required engineering rule in registry: ${ruleId}`);
  }
});

// 3. Secret Inventory & Workflow Parity (SEC-08 / SIG-03 / AGT-04 / SUP-05)
check("secrets-inventory-and-workflows (SEC-08 / SIG-03 / AGT-04 / SUP-05)", () => {
  const inv = readJsonAllowComments("ops/secrets.yaml");
  assert(inv.schema_version === 1, "ops/secrets.yaml schema_version must be 1");
  assert(typeof inv.updated_at === "string" && (() => { try { parseUtcTimestamp(inv.updated_at); return true; } catch { return false; } })(), "ops/secrets.yaml updated_at must be valid RFC 3339 UTC");
  assert(Array.isArray(inv.secrets) && inv.secrets.length > 0, "ops/secrets.yaml must list secrets");
  const secretByName = new Map();
  for (const s of inv.secrets) {
    for (const field of ["name", "kind", "owner", "holder", "env", "store", "blast_radius"]) {
      assert(typeof s[field] === "string" && s[field].trim().length > 0, `ops/secrets.yaml entry '${s.name ?? "<unnamed>"}' missing '${field}'`);
    }
    assert(Number.isInteger(s.rotation_days) && s.rotation_days >= 0, `ops/secrets.yaml entry '${s.name}' needs non-negative integer rotation_days`);
    assert(!secretByName.has(s.name), `Duplicate secret in ops/secrets.yaml: ${s.name}`);
    secretByName.set(s.name, s);
    assert(s.kind !== "editor-signing-key" && s.kind !== "owner-root-key", `Forbidden key kind in ops/secrets.yaml (SIG-03): ${s.name}`);
    if (s.holder === "agent") {
      assert(s.env === "dev" || s.env === "scratch", `Agent holds non-dev secret (AGT-04): ${s.name}`);
    }
    assert(!("value" in s) && !("secret" in s), `Secret value must never appear in ops/secrets.yaml: ${s.name}`);
  }

  const wfDir = path.join(ROOT, ".github", "workflows");
  const wfFiles = fs.readdirSync(wfDir).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"));
  assert(wfFiles.length >= 2, "Expected at least 2 GitHub workflow files");
  for (const f of wfFiles) {
    const content = fs.readFileSync(path.join(wfDir, f), "utf8");
    assert(/^permissions:\s*\{\s*\}\s*$/m.test(content), `Workflow ${f} must set top-level 'permissions: {}' (SUP-05)`);
    assert(!content.includes("pull_request_target"), `Workflow ${f} uses forbidden pull_request_target (SUP-05)`);
    for (const [, runner] of content.matchAll(/^\s*runs-on:\s*(\S+)/gm)) {
      assert(runner === "ubuntu-24.04", `Workflow ${f} must pin runs-on: ubuntu-24.04 (LOW-01), got '${runner}'`);
    }
    for (const [, action] of content.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)/gm)) {
      if (action.startsWith("./")) continue; // a reusable workflow from this same commit
      assert(/@[0-9a-f]{40}$/.test(action), `Workflow ${f} must pin ${action} to a full commit SHA (SUP-05)`);
    }

    for (const job of parseWorkflowJobs(content)) {
      for (const step of job.stepBlocks) {
        if (/uses:\s*actions\/checkout@/.test(step)) {
          assert(/^\s*persist-credentials:\s*false\s*$/m.test(step), `Workflow ${f} job '${job.id}' actions/checkout must set persist-credentials: false (SUP-05)`);
        }
        if (/uses:\s*actions\/setup-node@/.test(step)) {
          assert(/^\s*node-version-file:\s*["']?\.nvmrc["']?\s*$/m.test(step), `Workflow ${f} job '${job.id}' actions/setup-node must set node-version-file: ".nvmrc" (T-01)`);
        }
        const prodOnlyStep = /^\s*if:\s*[^\n]*inputs\.target_env\s*==\s*'production'/m.test(step);
        for (const [, refName] of step.matchAll(/secrets\.([A-Z0-9_]+)/g)) {
          if (refName === "GITHUB_TOKEN") continue;
          const entry = secretByName.get(refName);
          if (!assert(entry !== undefined, `Workflow ${f} references secret '${refName}' missing from ops/secrets.yaml (SEC-08)`)) {
            continue;
          }
          const allowed = allowedWorkflowEnvs(entry.store);
          if (allowed.repoWide) continue;
          if (job.environment === "${{ inputs.target_env }}") {
            const neededEnvs = prodOnlyStep ? ["production"] : ["staging", "production"];
            for (const envName of neededEnvs) {
              assert(
                allowed.envs.has(envName),
                `Workflow ${f} job '${job.id}' uses secret '${refName}' in environment '${envName}', which is not authorized by ops/secrets.yaml store '${entry.store}'`,
              );
            }
          } else if (job.environment) {
            assert(
              allowed.envs.has(job.environment),
              `Workflow ${f} job '${job.id}' uses secret '${refName}' in environment '${job.environment}', which is not authorized by ops/secrets.yaml store '${entry.store}'`,
            );
          } else {
            assert(
              false,
              `Workflow ${f} job '${job.id}' uses environment-scoped secret '${refName}' without declaring a GitHub environment`,
            );
          }
        }
      }
    }

    if (f === "stage0-governance.yml") {
      assert(/OSV_VER="2\.7\.1"/.test(content), "stage0-governance.yml must pin osv-scanner v2.7.1 (T-01)");
      assert(/[0-9a-f]{64}\s+\/tmp\/osv-scanner"\s*\|\s*sha256sum --check/.test(content), "stage0-governance.yml must verify osv-scanner SHA-256 checksum (T-01 / SUP-02)");
      assert(
        content.includes("scan source --lockfile=pnpm-lock.yaml --lockfile=step0/uv.lock"),
        "stage0-governance.yml osv-scanner must scan both pnpm-lock.yaml and step0/uv.lock (T-01 / F21)",
      );
    }
  }
});

// 4. OPS-01 Alerts & Runbooks
check("alerts-and-runbooks (OPS-01)", () => {
  const alertsDoc = readJsonAllowComments("ops/alerts/step0-alerts.yaml");
  assert(alertsDoc.schema_version === 1, "ops/alerts/step0-alerts.yaml schema_version must be 1");
  assert(Array.isArray(alertsDoc.alerts) && alertsDoc.alerts.length >= 4, "Expected Step 0 alerts");
  for (const a of alertsDoc.alerts) {
    assert(typeof a.alert === "string" && a.alert.length > 0, "Alert entry missing alert name");
    assert(["page", "ticket", "warn", "info"].includes(a.severity), `Invalid alert severity on ${a.alert}: ${a.severity}`);
    if (a.severity === "page") {
      assert(typeof a.slo === "string" && a.slo.length > 0, `Paging alert ${a.alert} missing slo`);
      assert(typeof a.owner === "string" && a.owner.length > 0, `Paging alert ${a.alert} missing owner`);
      assert(typeof a.runbook === "string" && fs.existsSync(path.join(ROOT, a.runbook)), `Paging alert ${a.alert} runbook missing: ${a.runbook}`);
    }
  }
});

// 5. CODEOWNERS & Branch Protection Policy (AGT-02 / T-62)
check("codeowners-and-branch-protection (AGT-02 / T-62)", () => {
  const co = fs.readFileSync(path.join(ROOT, "CODEOWNERS"), "utf8");
  for (const p of [
    "/packages/signing/",
    "/packages/contracts/",
    "/packages/compiler/",
    "/packages/ad-boot/",
    "/gates/",
    "/scripts/",
    "/tests/",
    "/.github/",
    "/CODEOWNERS",
    "/edge/",
    "/trust/",
    "/step0/",
    "/ops/",
    "/.npmrc",
    "/.nvmrc",
    "/package.json",
    "/pnpm-lock.yaml",
    "/engineering-rules/",
    "/packages/newsroom/",
    "/newsroom/",
    "/content/signatures/",
    "/content/attributions.json",
    "/content/evidence.json",
    "/SPEC_AMENDMENT_2026-12-20.md",
    "/SPEC_AMENDMENT_2026-12-23.md",
    "/SPEC_AMENDMENT_2026-12-24.md",
    "/SPEC_AMENDMENT_2026-12-24-NEWSROOM.md",
  ]) {
    assert(co.includes(p), `CODEOWNERS missing protected path: ${p}`);
  }
  assert(!/bot\]|github-actions/i.test(co), "CODEOWNERS must list humans only");

  const bp = readJsonAllowComments("ops/branch-protection.json");
  assert(bp.enforce_admins === true, "branch-protection enforce_admins must be true");
  assert(bp.allow_force_pushes === false, "branch-protection allow_force_pushes must be false");
  assert(bp.required_pull_request_reviews?.require_code_owner_reviews === true, "require_code_owner_reviews must be true");
  for (const job of ["stage0-governance", "no-same-pr-gate-weakening", "osv-scanner", "verify-all"]) {
    assert(bp.required_status_checks?.contexts?.includes(job), `branch-protection must require the ${job} check`);
  }
  assert(bp.required_pull_request_reviews?.bypass_pull_request_allowances === null, "bypass_pull_request_allowances must be null");

  // Every required status check in branch-protection.json must correspond to a real non-matrix PR job targeting main.
  const wfDir = path.join(ROOT, ".github", "workflows");
  const wfFiles = fs.readdirSync(wfDir).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"));
  const prCheckNames = new Set();
  const used = new Set();
  for (const f of wfFiles) {
    const content = fs.readFileSync(path.join(wfDir, f), "utf8");
    for (const [, name] of content.matchAll(/^    environment: ([a-z0-9-]+)$/gm)) used.add(name);
    if (triggersOnPullRequestToMain(content)) {
      for (const job of parseWorkflowJobs(content)) {
        if (!job.hasMatrix && !job.usesReusable) {
          prCheckNames.add(job.name);
        }
      }
    }
  }
  for (const ctx of bp.required_status_checks?.contexts ?? []) {
    assert(
      prCheckNames.has(ctx),
      `ops/branch-protection.json required status check '${ctx}' does not match any non-matrix pull_request workflow job targeting main`,
    );
  }

  const listed = new Map((bp.environments ?? []).map((e) => [e.name, e]));
  for (const name of ["staging", "production", ...used]) assert(listed.has(name), `ops/branch-protection.json does not list the environment '${name}'`);
  for (const e of listed.values()) assert(JSON.stringify(e.branches) === '["main"]', `environment '${e.name}' must accept main only`);
  assert(listed.get("production")?.needs_reviewer === true, "production must need a reviewer");
});

// 6. Step 0 Pre-Registration, Non-Prefix Slugs, Verbatim step0_sim.py & Bot-UA Hashes (R3.13 / F21)
check("step0-preregistration-and-hashes (R3.13 / F21 / CRIT-07 / CRIT-09)", () => {
  const prereg = readJsonAllowComments("step0/PREREGISTRATION.json");

  // The pre-registered hash is the reference everywhere. The original in the audit folder is private, so only the
  // owner's own checkout can compare with it as well.
  const simHash = sha256File("step0/step0_sim.py");
  const original = "audit-2026-12-05/gemini-step0/code/step0_sim.py";
  if (fs.existsSync(path.join(ROOT, original))) {
    const origHash = sha256File(original);
    assert(simHash === origHash, `step0/step0_sim.py drifted from audit reference (${simHash} !== ${origHash})`);
  }
  assert(prereg.analysis_code.script_sha256 === simHash, `PREREGISTRATION.json script_sha256 mismatch (${prereg.analysis_code.script_sha256} !== ${simHash})`);
  if (assert(fs.existsSync(path.join(ROOT, "step0/uv.lock")), "Missing step0/uv.lock (F21)")) {
    const uvLock = fs.readFileSync(path.join(ROOT, "step0/uv.lock"), "utf8");
    assert(/name = "numpy"/.test(uvLock), "step0/uv.lock must pin numpy (F21)");
    assert(!/name = "scipy"/.test(uvLock), "step0/uv.lock must remain NumPy-only without scipy (F21)");
  }

  // Bot-UA exclusion hash match
  const botHash = sha256File("step0/bot-ua-exclusions.json");
  assert(prereg.edge_provider.bot_ua_exclusions_sha256 === botHash, "PREREGISTRATION.json bot_ua_exclusions_sha256 mismatch");

  // Statistical gate constants
  const g = prereg.statistical_gate;
  assert(g.prior_med_usd === 1.8 && g.prior_sd_log === 1.0 && g.grid_points === 3000, "Prior/grid mismatch");
  assert(JSON.stringify(g.interim_look_days) === "[60,67,74,81,88]", "Interim look days must be [60,67,74,81,88]");
  assert(g.interim_pass_p5 === 0.80 && g.interim_fail_p5 === 0.10, "Interim pass/fail threshold mismatch");
  assert(g.final_look_day === 90 && g.final_pass_p5 === 0.50 && g.final_pass_p35 === 0.95, "Day 90 threshold mismatch");
  assert(g.incident_extension_cap_day === 120 && g.incident_extension_trigger_days === 21, "Incident extension bounds mismatch");
  assert(g.min_us_pvs === 4000 && g.min_qualifying_weeks === 8 && g.min_week_us_pvs === 100, "Minimum data mismatch");
  assert(g.ivt_lag_hours === 72 && g.month_end_finalized_reconcile_day_of_month === 4, "IVT lag / month-end reconcile day mismatch");
  assert(g.adsense_api_v2.reporting_time_zone === "GOOGLE_TIME_ZONE", "AdSense API must use GOOGLE_TIME_ZONE (HIGH-08)");
  assert(g.adsense_api_v2.iana_time_zone === "America/Los_Angeles", "AdSense API IANA time zone must be America/Los_Angeles (HIGH-08)");
  assert(g.adsense_api_v2.join_dimensions.includes("CUSTOM_CHANNEL_ID"), "AdSense API must join on CUSTOM_CHANNEL_ID (HIGH-08)");
  assert(
    g.adsense_rejection_hard_stop?.max_consecutive_remediated_low_value === 2 &&
      g.adsense_rejection_hard_stop?.max_total_low_value === 3,
    "AdSense rejection hard stop must be 2 consecutive / 3 total (R3.13)",
  );
  assert(prereg.experimental_modules.m1_release_twins.enabled === false, "M1 must be deferred out of Step 0 (CRIT-09)");

  // 30 non-prefix Utility slugs + 15 non-prefix News slugs + zero Regional Fed/FRED sources + zero agency-impersonation prefixes
  const utilPages = prereg.cohorts.utility.pages;
  const newsSlots = prereg.cohorts.news.scheduled_slots;
  assert(utilPages.length === 30, `Expected 30 utility pages, got ${utilPages.length}`);
  assert(newsSlots.length === 15, `Expected 15 news slots, got ${newsSlots.length}`);

  const assertPrefixFree = (slugs, label) => {
    const uniq = new Set(slugs);
    assert(uniq.size === slugs.length, `Duplicate slug in ${label}`);
    for (let i = 0; i < slugs.length; i++) {
      assert(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slugs[i]), `Invalid slug format in ${label}: ${slugs[i]}`);
      for (let j = 0; j < slugs.length; j++) {
        if (i !== j && slugs[j].startsWith(slugs[i])) {
          assert(false, `Prefix collision in ${label}: '${slugs[i]}' is a prefix of '${slugs[j]}'`);
        }
      }
    }
  };
  assertPrefixFree(utilPages.map((p) => p.slug), "utility");
  assertPrefixFree(newsSlots.map((p) => p.slug), "news");

  for (const p of utilPages) {
    assert(!/^(irs|ssa|cms|official)-/i.test(p.slug), `Slug risks federal impersonation (31 USC 333): ${p.slug}`);
    assert(!/fred|newyorkfed|stlouisfed/i.test(p.agency), `Non-17-USC-105 agency forbidden: ${p.agency}`);
  }
  newsSlots.forEach((s, idx) => {
    assert(s.min_window_day === 6 * idx, `News slot ${s.slot} must have min_window_day=${6 * idx}, got ${s.min_window_day}`);
  });
});

// 7. The public tree holds nothing private (SPEC_AMENDMENT_2026-12-24-NEWSROOM D6)
check("public-tree (NEWSROOM D6)", () => {
  for (const problem of checkPublicTree(ROOT)) assert(false, problem);
});

// 8. R3.10 Key Registry, SSHSIG FIDO UP+UV Parser Self-Test, Fail-Closed Signatures & Repo Private-Key Scan (T-62 / SIG-03 / CRIT-03)
check("key-registry-fido-parser-and-private-key-scan (T-62 / SIG-03 / CRIT-03)", () => {
  const regSchema = readJsonAllowComments("trust/key_registry.schema.json");
  const rawReg = readJsonAllowComments("trust/key_registry.json");
  const reg = parseKeyRegistryDocument(rawReg);
  const keyItemProps = regSchema.properties.keys.items.properties;
  const keyIdRe = new RegExp(keyItemProps.keyId.pattern);
  const principalRe = new RegExp(keyItemProps.principal.pattern);
  const tsRe = new RegExp(regSchema.properties.updated_at.pattern);

  assert(reg.purpose === "latestbreaking/r3.10/key-registry", "Wrong key_registry purpose");
  assert(reg.activation_delay_seconds >= 600, "R3.10 activation delay must be >= 600s");
  assert(reg.fido_required_flags_mask === 5, "FIDO flags mask must be 5 (UP 0x01 | UV 0x04)");
  assert(Number.isInteger(reg.sequence) && reg.sequence >= 0, "key_registry.json needs an integer sequence");
  assert(tsRe.test(reg.updated_at), `key_registry.json updated_at fails schema pattern: ${reg.updated_at}`);
  for (const k of reg.keys) {
    assert(keyIdRe.test(k.keyId), `Key registry keyId fails schema pattern: ${k.keyId}`);
    assert(k.editorId.length >= 2, `Key registry editorId too short: ${k.editorId}`);
    assert(principalRe.test(k.principal), `Key registry principal fails schema pattern: ${k.principal}`);
    assert(k.publicKey.length >= 32, `Key registry publicKey too short on ${k.keyId}`);
    assert(tsRe.test(k.addedAt) && tsRe.test(k.notBefore), `Key registry timestamps fail schema pattern on ${k.keyId}`);
    if (k.revokedAt !== null) assert(tsRe.test(k.revokedAt), `Key registry revokedAt fails schema pattern on ${k.keyId}`);
  }

  const rawPin = readJsonAllowComments("trust/owner_root.json");
  const pin = parseOwnerRootPin(rawPin);
  assert(reg.sequence >= pin.minimumRegistrySequence, "key_registry.json is older than the pinned minimum sequence");
  assert((reg.status === "ACTIVE") === (pin.ownerRoot !== null), "key_registry.json and owner_root.json disagree about the ceremony");

  const edgePubkeys = readJsonAllowComments("trust/edge_pubkeys.json");
  assert(edgePubkeys.schema_version === 1, "trust/edge_pubkeys.json schema_version must be 1");
  assert(["AWAITING_OWNER_HARDWARE_CEREMONY", "ACTIVE"].includes(edgePubkeys.status), `Invalid trust/edge_pubkeys.json status: ${edgePubkeys.status}`);
  assert(Array.isArray(edgePubkeys.release_manifest_pubkeys), "trust/edge_pubkeys.json release_manifest_pubkeys must be array");
  assert(Array.isArray(edgePubkeys.emergency_kill_sheet_pubkeys), "trust/edge_pubkeys.json emergency_kill_sheet_pubkeys must be array");

  // Synthetic SSHSIG FIDO UP+UV parser unit verification (in-memory only, zero disk keys)
  const encodeStr = (b) => {
    const buf = Buffer.isBuffer(b) ? b : Buffer.from(b, "utf8");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(buf.length, 0);
    return Buffer.concat([len, buf]);
  };
  const makeSyntheticSshSig = (flagsByte) => {
    const inner = Buffer.concat([
      encodeStr("sk-ssh-ed25519@openssh.com"),
      encodeStr(Buffer.alloc(64, 0xaa)),
      Buffer.from([flagsByte]),
      Buffer.from([0, 0, 0, 1]),
    ]);
    const ver = Buffer.alloc(4);
    ver.writeUInt32BE(1, 0);
    const body = Buffer.concat([
      Buffer.from("SSHSIG", "ascii"),
      ver,
      encodeStr("synthetic-pubkey"),
      encodeStr("latestbreaking/r3.0/sign"),
      encodeStr(""),
      encodeStr("sha512"),
      encodeStr(inner),
    ]);
    return `-----BEGIN SSH SIGNATURE-----\n${body.toString("base64")}\n-----END SSH SIGNATURE-----\n`;
  };
  const parsedNone = parseSshSigFidoFlags(makeSyntheticSshSig(0x00));
  assert(parsedNone.userPresence === false && parsedNone.userVerification === false, "Parser failed on 0x00");
  const parsedUpOnly = parseSshSigFidoFlags(makeSyntheticSshSig(0x01));
  assert(parsedUpOnly.userPresence === true && parsedUpOnly.userVerification === false, "Parser failed to reject UV=0");
  const parsedUvOnly = parseSshSigFidoFlags(makeSyntheticSshSig(0x04));
  assert(parsedUvOnly.userPresence === false && parsedUvOnly.userVerification === true, "Parser failed to reject UP=0");
  const parsedUpUv = parseSshSigFidoFlags(makeSyntheticSshSig(0x05));
  assert(parsedUpUv.userPresence === true && parsedUpUv.userVerification === true, "Parser failed to accept UP+UV=0x05");

  // Private keys may not exist anywhere in the repository, encrypted ones included (SIG-03).
  const privateKeyHeader = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/;
  const skippedDirs = new Set([".git", ".venv", "node_modules", "dist", "__pycache__"]);
  let scanned = 0;
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!skippedDirs.has(ent.name)) walk(full);
      } else if (ent.isFile()) {
        scanned++;
        const rel = path.relative(ROOT, full);
        assert(!/^(?:id_ed25519|lb_(?:editor|owner|kill)_)/.test(ent.name) || ent.name.endsWith(".pub"), `Private key file name in repository: ${rel}`);
        assert(!privateKeyHeader.test(fs.readFileSync(full, "latin1")), `Private key material detected in repository file: ${rel}`);
      }
    }
  };
  walk(ROOT);
  if (!CUSTOM_ROOT) {
    assert(scanned > 200, `Private-key scan covered only ${scanned} files`);
  }

  // Fail-closed owner signature verification: runs unconditionally whenever ACTIVE or signature files exist (zero npm deps).
  const sigArtifactPaths = [
    "trust/key_registry.sig.json",
    "step0/PREREGISTRATION.sig.json",
    "trust/key_registry.sig",
    "step0/PREREGISTRATION.sig",
  ];
  const presentSigArtifacts = sigArtifactPaths.filter((p) => fs.existsSync(path.join(ROOT, p)));

  if (reg.status === "AWAITING_OWNER_HARDWARE_CEREMONY") {
    assert(!VERIFY_SIGS, "Cannot --verify-signatures before the owner hardware ceremony");
    assert(
      presentSigArtifacts.length === 0,
      `Signature artifacts present while trust/key_registry.json is AWAITING_OWNER_HARDWARE_CEREMONY: ${presentSigArtifacts.join(", ")}`,
    );
    warnings.push("trust/key_registry.json is AWAITING_OWNER_HARDWARE_CEREMONY (run scripts/owner-key-ceremony.ps1 with two FIDO2 keys before Stage 1 signing).");
  } else {
    const nowUtc = parseUtcTimestamp(new Date().toISOString());
    const registryOutcome = loadVerifiedKeyRegistry(path.join(ROOT, "trust"), nowUtc);
    assert(
      registryOutcome.status === "verified",
      `owner signature on trust/key_registry.json failed: ${registryOutcome.status === "unavailable" ? registryOutcome.detail : "unknown"}`,
    );
    const preregProblem = findPreregistrationProblem(ROOT);
    assert(preregProblem === null, `owner signature on step0/PREREGISTRATION.json failed: ${preregProblem}`);

    const skKeys = reg.keys.filter((k) => k.algorithm === "ed25519-sk-fido-up-uv" && k.revokedAt === null);
    if (skKeys.length > 0) {
      const allowedPath = path.join(ROOT, "trust", "editors.allowed_signers");
      if (assert(fs.existsSync(allowedPath), "Missing trust/editors.allowed_signers for active ed25519-sk keys")) {
        const allowedSigners = fs.readFileSync(allowedPath, "utf8");
        for (const k of skKeys) {
          assert(
            allowedSigners.includes(k.principal) && allowedSigners.includes(k.publicKey),
            `trust/editors.allowed_signers missing active ed25519-sk key '${k.keyId}' (${k.principal})`,
          );
        }
      }
    }
  }
});

// 9. Compliance Pre-Launch Packets & Statutory Integrity (R3.15 / R3.13)
check("compliance-packets-present (R3.15 / R3.13)", () => {
  for (const f of [
    "SPEC_AMENDMENT_2026-12-20.md",
    "SPEC_AMENDMENT_2026-12-23.md",
    "SPEC_AMENDMENT_2026-12-24.md",
    "SPEC_AMENDMENT_2026-12-24-NEWSROOM.md",
    "ops/compliance/R3.15-counsel-and-insurance-checklist.md",
    "ops/compliance/R3.13-ymyl-reviewers.json",
    "ops/compliance/adsense-11190248-policy-reading.md",
    "ops/dependencies.md",
    "ops/expected-grants.sql",
    "ops/drills/README.md",
  ]) {
    assert(fs.existsSync(path.join(ROOT, f)), `Missing required Stage 0 compliance artifact: ${f}`);
  }

  const r315 = fs.readFileSync(path.join(ROOT, "ops/compliance/R3.15-counsel-and-insurance-checklist.md"), "utf8");
  for (const statute of [
    "31 U.S.C. § 333(b)",
    "42 U.S.C. § 1320b-10",
    "16 CFR Part 461",
    "Tex. Gov't Code § 81.101(c)",
    "26 CFR § 301.7701-15(f)(1)(viii)",
    "42 CFR § 422.2260",
    "17 U.S.C. § 105",
  ]) {
    assert(r315.includes(statute), `R3.15 legal register missing required statutory citation: ${statute}`);
  }
  assert(/media liability/i.test(r315) && /errors-and-omissions/i.test(r315), "R3.15 legal register must track media liability & errors-and-omissions (E&O) insurance status");
  assert(r315.includes("SPEC_AMENDMENT_2026-12-23.md"), "R3.15 legal register must cite SPEC_AMENDMENT_2026-12-23.md (B7)");

  const policy11190248 = fs.readFileSync(path.join(ROOT, "ops/compliance/adsense-11190248-policy-reading.md"), "utf8");
  for (const marker of ["answer/11190248", "600 words", "three worked examples", "Low value content", "SPEC_AMENDMENT_2026-12-23.md"]) {
    assert(policy11190248.includes(marker), `adsense-11190248-policy-reading.md missing required policy element: ${marker}`);
  }

  const specA = fs.readFileSync(path.join(ROOT, "SPEC_AMENDMENT_2026-12-20.md"), "utf8");
  for (let i = 1; i <= 8; i++) {
    assert(specA.includes(`### A${i}.`), `SPEC_AMENDMENT_2026-12-20.md missing binding closure section A${i}`);
  }

  const ymyl = readJsonAllowComments("ops/compliance/R3.13-ymyl-reviewers.json");
  assert(ymyl.schema_version === 1, "R3.13-ymyl-reviewers.json schema_version must be 1");
  assert(ymyl.ymyl_invariant === "reviewedBy !== author", "YMYL reviewer invariant missing");
  assert(["NO_REVIEWERS_ADS_OFF", "ACTIVE"].includes(ymyl.status), `Invalid R3.13-ymyl-reviewers.json status: ${ymyl.status}`);
  assert(Array.isArray(ymyl.reviewers), "R3.13-ymyl-reviewers.json reviewers must be an array");
  for (const field of [
    "slug",
    "author_id",
    "reviewed_by",
    "statutory_sources",
    "calculator_summary",
    "worked_examples_count",
    "year_over_year_delta_summary",
    "plain_language_cliff_analysis",
    "policy_11190248_mapping",
  ]) {
    assert(
      Array.isArray(ymyl.required_per_page_added_value_fields) && ymyl.required_per_page_added_value_fields.includes(field),
      `R3.13-ymyl-reviewers.json missing required_per_page_added_value_fields entry: ${field}`,
    );
  }
  if (ymyl.status !== "ACTIVE") {
    assert(ymyl.reviewers.length === 0, "R3.13-ymyl-reviewers.json has reviewers listed while status is not ACTIVE");
    const attrPath = path.join(ROOT, "content/attributions.json");
    if (fs.existsSync(attrPath)) {
      const attrs = readJsonAllowComments("content/attributions.json");
      const attrPages = attrs.pages && typeof attrs.pages === "object" ? Object.keys(attrs.pages) : [];
      assert(attrPages.length === 0, `content/attributions.json lists ${attrPages.length} pages while R3.13-ymyl-reviewers.json is not ACTIVE`);
    }
    warnings.push("No reviewer is registered, so every page stays without ads (SPEC_AMENDMENT_2026-12-23 B3).");
  } else {
    assert(ymyl.reviewers.length > 0, "R3.13-ymyl-reviewers.json is ACTIVE but lists 0 reviewers");
    for (const r of ymyl.reviewers) {
      assert(typeof r.reviewer_id === "string" && r.reviewer_id.length > 0, "ACTIVE reviewer missing reviewer_id");
      assert(typeof r.full_name === "string" && r.full_name.length > 0, `ACTIVE reviewer ${r.reviewer_id} missing full_name`);
      assert(typeof r.credentials === "string" && r.credentials.length > 0, `ACTIVE reviewer ${r.reviewer_id} missing credentials`);
      assert(
        typeof r.registered_at === "string" && (() => { try { parseUtcTimestamp(r.registered_at); return true; } catch { return false; } })(),
        `ACTIVE reviewer ${r.reviewer_id} needs valid RFC 3339 UTC registered_at`,
      );
    }
  }
});

if (passed.length + errors.length === 0) {
  errors.push(`[FAIL] Filter --only=${onlyArg} matched 0 checks (fail closed).`);
}

console.log(`\nStage 0 Verification Summary: ${passed.length} checks passed, ${failedChecks} failed, ${errors.length} problems, ${warnings.length} warnings`);
for (const p of passed) console.log(`  [PASS] ${p}`);
for (const w of warnings) console.log(`  [WARN] ${w}`);
for (const e of errors) console.error(`  ${e}`);

if (errors.length > 0) {
  process.exitCode = 1;
}
