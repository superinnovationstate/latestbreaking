/**
 * Stage 0 Governance, Supply-Chain, Compliance & Cryptographic Fail-Closed Proof (Steps 0.1–0.4)
 *
 * Exercises `scripts/verify-stage0.mjs` against both the live repository and hermetic temporary copies
 * with targeted regressions, proving every Stage 0 invariant fails closed without fabricating human
 * signatures, counsel approvals, or reviewers.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { WAVE1_UTILITY_PAGES, WAVE2_UTILITY_PAGES } from "../../packages/compiler/src/index.ts";
import {
  parseUtcTimestamp,
  R3_10_CONTROL_NAMESPACE,
  type KeyRegistryDocument,
  type OwnerDocumentSignature,
} from "../../packages/contracts/src/types.ts";
import { buildOwnerDocumentMessage } from "../../packages/signing/canonical.ts";
import { KEY_REGISTRY_PURPOSE, ownerRootFingerprint } from "../../packages/signing/src/keyRegistry.ts";
import {
  STEP0_FINAL_LOOK_DAY,
  STEP0_FINAL_PASS_P35,
  STEP0_FINAL_PASS_P5,
  STEP0_GRID_MAX_USD,
  STEP0_GRID_MIN_USD,
  STEP0_GRID_POINTS,
  STEP0_INCIDENT_EXTENSION_CAP_DAY,
  STEP0_INCIDENT_EXTENSION_TRIGGER_DAYS,
  STEP0_INTERIM_FAIL_P5,
  STEP0_INTERIM_LOOK_DAYS,
  STEP0_INTERIM_PASS_P5,
  STEP0_IVT_FLAG_THRESHOLD_PCT,
  STEP0_IVT_LAG_DAYS,
  STEP0_MIN_QUALIFYING_WEEKS,
  STEP0_MIN_US_PVS,
  STEP0_MIN_WEEK_US_PVS,
  STEP0_PREREGISTERED_PRIOR_MED_USD,
  STEP0_PREREGISTERED_PRIOR_SD_LOG,
} from "../../packages/step0-gate/src/index.ts";
import { PREREGISTRATION_PURPOSE } from "../../packages/compiler/src/trustStore.ts";
import { buildCeremonyDocuments, installCeremonyDocuments } from "../../scripts/owner-key-ceremony.ts";
import { createSoftwareSecurityKey } from "../helpers/softwareSk.ts";

const REPO_ROOT = process.cwd();
const VERIFY_STAGE0_SCRIPT = path.join(REPO_ROOT, "scripts", "verify-stage0.mjs");

interface VerifyResult {
  readonly status: number;
  readonly output: string;
}

function runVerifyStage0(rootDir: string, extraArgs: readonly string[] = []): VerifyResult {
  const res = spawnSync(process.execPath, [VERIFY_STAGE0_SCRIPT, `--root=${rootDir}`, ...extraArgs], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  return {
    status: res.status ?? 1,
    output: `${res.stdout ?? ""}\n${res.stderr ?? ""}`,
  };
}

function copyInto(rootDir: string, relPath: string): void {
  const src = path.join(REPO_ROOT, relPath);
  const dst = path.join(rootDir, relPath);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
}

function withStage0Fixture(paths: readonly string[], fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-stage0-"));
  try {
    for (const rel of paths) copyInto(dir, rel);
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function editFile(rootDir: string, relPath: string, transform: (text: string) => string): void {
  const full = path.join(rootDir, relPath);
  const original = fs.readFileSync(full, "utf8");
  const updated = transform(original);
  assert.notEqual(updated, original, `expected transform to modify ${relPath}`);
  fs.writeFileSync(full, updated, "utf8");
}

describe("Stage 0 governance verifier (Steps 0.1–0.4)", () => {
  it("passes cleanly on the live repository", () => {
    if (fs.existsSync(path.join(REPO_ROOT, ".git"))) {
      const res = runVerifyStage0(REPO_ROOT);
      assert.equal(res.status, 0, res.output);
      assert.match(res.output, /9 checks passed, 0 failed, 0 problems/);
      return;
    }
    for (const checkFilter of [
      "toolchain",
      "gates-registry",
      "secrets-inventory",
      "alerts-and-runbooks",
      "codeowners",
      "step0-preregistration",
      "key-registry",
      "compliance",
    ]) {
      const res = runVerifyStage0(REPO_ROOT, [`--only=${checkFilter}`]);
      assert.equal(res.status, 0, `${checkFilter}: ${res.output}`);
    }
  });

  it("enforces Step 0.1 toolchain, .npmrc, dependency ledger parity, runner pinning, and workflow-secret scoping", () => {
    const step01Files = [
      "package.json",
      ".nvmrc",
      ".npmrc",
      "ops/dependencies.md",
      "ops/secrets.yaml",
      "step0/uv.lock",
      ".github/workflows",
    ];

    withStage0Fixture(step01Files, (dir) => {
      assert.equal(runVerifyStage0(dir, ["--only=toolchain"]).status, 0);
      assert.equal(runVerifyStage0(dir, ["--only=secrets-inventory"]).status, 0);
    });

    // Missing frozen-lockfile in .npmrc
    withStage0Fixture(step01Files, (dir) => {
      editFile(dir, ".npmrc", (s) => s.replace("frozen-lockfile=true", "frozen-lockfile=false"));
      const r = runVerifyStage0(dir, ["--only=toolchain"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /frozen-lockfile=true/);
    });

    // Exact devDependency version mismatch against ops/dependencies.md
    withStage0Fixture(step01Files, (dir) => {
      editFile(dir, "ops/dependencies.md", (s) => s.replace("`0.28.2`", "`0.28.1`"));
      const r = runVerifyStage0(dir, ["--only=toolchain"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /esbuild@0\.28\.2/);
    });

    // Phantom Active devDependency row in ops/dependencies.md (reverse parity)
    withStage0Fixture(step01Files, (dir) => {
      editFile(
        dir,
        "ops/dependencies.md",
        (s) =>
          s.replace(
            "| `@types/node` |",
            "| `left-pad` | `1.3.0` | devDependency | stale | none | checked | MIT | **Active (Stage 1)** |\n| `@types/node` |",
          ),
      );
      const r = runVerifyStage0(dir, ["--only=toolchain"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /left-pad@1\.3\.0/);
    });

    // Mis-scoped secret store in ops/secrets.yaml (regression of CLOUDFLARE_DEPLOY_API_TOKEN bug)
    withStage0Fixture(step01Files, (dir) => {
      editFile(dir, "ops/secrets.yaml", (s) =>
        s.replace('"store": "github-environment:staging, production",', '"store": "github-environment:production",'),
      );
      const r = runVerifyStage0(dir, ["--only=secrets-inventory"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /CLOUDFLARE_DEPLOY_API_TOKEN.*staging/);
    });

    // Non-pinned runner (ubuntu-latest / macos-latest)
    withStage0Fixture(step01Files, (dir) => {
      editFile(dir, ".github/workflows/stage0-governance.yml", (s) => s.replace("runs-on: ubuntu-24.04", "runs-on: ubuntu-latest"));
      const r = runVerifyStage0(dir, ["--only=secrets-inventory"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /runs-on: ubuntu-24\.04/);
    });

    // actions/checkout without persist-credentials: false
    withStage0Fixture(step01Files, (dir) => {
      editFile(dir, ".github/workflows/stage0-governance.yml", (s) => s.replace("persist-credentials: false", "persist-credentials: true"));
      const r = runVerifyStage0(dir, ["--only=secrets-inventory"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /persist-credentials: false/);
    });

    // actions/setup-node without node-version-file: ".nvmrc"
    withStage0Fixture(step01Files, (dir) => {
      editFile(dir, ".github/workflows/stage0-governance.yml", (s) => s.replace('node-version-file: ".nvmrc"', 'node-version: "26"'));
      const r = runVerifyStage0(dir, ["--only=secrets-inventory"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /node-version-file/);
    });

    // stage0-governance.yml osv-scanner dropping step0/uv.lock
    withStage0Fixture(step01Files, (dir) => {
      editFile(dir, ".github/workflows/stage0-governance.yml", (s) =>
        s.replace("--lockfile=pnpm-lock.yaml --lockfile=step0/uv.lock", "--lockfile=pnpm-lock.yaml"),
      );
      const r = runVerifyStage0(dir, ["--only=secrets-inventory"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /step0\/uv\.lock/);
    });
  });

  it("enforces Step 0.2 branch-protection PR job parity, CODEOWNERS supply-chain paths, and full registry.schema.json validation", () => {
    const bpFiles = ["CODEOWNERS", "ops/branch-protection.json", ".github/workflows"];
    withStage0Fixture(bpFiles, (dir) => {
      assert.equal(runVerifyStage0(dir, ["--only=codeowners"]).status, 0);
    });

    // Branch protection referencing a status check whose PR workflow job was renamed/removed
    withStage0Fixture(bpFiles, (dir) => {
      editFile(dir, "ops/branch-protection.json", (s) => s.replace('"verify-all"', '"verify-all",\n      "nonexistent-pr-check"'));
      const r = runVerifyStage0(dir, ["--only=codeowners"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /nonexistent-pr-check/);
    });

    // CODEOWNERS missing /.npmrc
    withStage0Fixture(bpFiles, (dir) => {
      editFile(dir, "CODEOWNERS", (s) => s.replace("/.npmrc", "/.other"));
      const r = runVerifyStage0(dir, ["--only=codeowners"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /\/\.npmrc/);
    });

    // Full gates/registry.schema.json validation (unknown key, invalid tier, rule family mismatch)
    const regFiles = [
      "package.json",
      "gates",
      "scripts",
      "engineering-rules",
      "SPEC_AMENDMENT_2026-12-24-NEWSROOM.md",
      "tests/gates",
    ];
    withStage0Fixture(regFiles, (dir) => {
      editFile(dir, "gates/registry.yaml", (s) => s.replace('"schema_version": 1,', '"schema_version": 1,\n  "rogue_field": true,'));
      const r = runVerifyStage0(dir, ["--only=gates-registry"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /unknown root key 'rogue_field'/);
    });

    withStage0Fixture(regFiles, (dir) => {
      editFile(dir, "gates/registry.yaml", (s) => s.replace('"tier": "pr",', '"tier": "ad-hoc",'));
      const r = runVerifyStage0(dir, ["--only=gates-registry"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /Invalid tier on T-01/);
    });

    withStage0Fixture(regFiles, (dir) => {
      editFile(dir, "gates/registry.yaml", (s) => s.replace('"id": "SIG-01", "family": "SIG"', '"id": "SIG-01", "family": "SEC"'));
      const r = runVerifyStage0(dir, ["--only=gates-registry"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /does not match id prefix/);
    });
  });

  it("enforces Step 0.3 statutory compliance packet content and R3.13 reviewer/attribution consistency", () => {
    const compFiles = [
      "SPEC_AMENDMENT_2026-12-20.md",
      "SPEC_AMENDMENT_2026-12-23.md",
      "SPEC_AMENDMENT_2026-12-24.md",
      "SPEC_AMENDMENT_2026-12-24-NEWSROOM.md",
      "ops/compliance",
      "ops/dependencies.md",
      "ops/expected-grants.sql",
      "ops/drills/README.md",
      "content/attributions.json",
    ];
    withStage0Fixture(compFiles, (dir) => {
      assert.equal(runVerifyStage0(dir, ["--only=compliance"]).status, 0);
    });

    // Missing explicit 31 U.S.C. § 333(b) citation
    withStage0Fixture(compFiles, (dir) => {
      editFile(dir, "ops/compliance/R3.15-counsel-and-insurance-checklist.md", (s) => s.replaceAll("31 U.S.C. § 333(b)", "31 U.S.C. § 333"));
      const r = runVerifyStage0(dir, ["--only=compliance"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /31 U\.S\.C\. § 333\(b\)/);
    });

    // Empty / stripped AdSense 11190248 reading
    withStage0Fixture(compFiles, (dir) => {
      fs.writeFileSync(path.join(dir, "ops/compliance/adsense-11190248-policy-reading.md"), "# placeholder\n", "utf8");
      const r = runVerifyStage0(dir, ["--only=compliance"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /answer\/11190248/);
    });

    // Attribution entry while R3.13-ymyl-reviewers.json is inactive
    withStage0Fixture(compFiles, (dir) => {
      fs.writeFileSync(
        path.join(dir, "content/attributions.json"),
        JSON.stringify({ pages: { "/tools/federal-income-tax-brackets": { author_id: "a", reviewer_id: "r" } } }),
        "utf8",
      );
      const r = runVerifyStage0(dir, ["--only=compliance"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /content\/attributions\.json lists 1 pages/);
    });
  });

  it("enforces Step 0.4 fail-closed owner signature verification automatically without --verify-signatures (ed25519-sk UP+UV and ed25519-rfc8032)", () => {
    const trustFiles = ["trust", "step0/PREREGISTRATION.json"];

    // Stray signature file while ceremony is still AWAITING_OWNER_HARDWARE_CEREMONY fails closed
    withStage0Fixture(trustFiles, (dir) => {
      fs.writeFileSync(path.join(dir, "trust/key_registry.sig.json"), '{"schemaVersion":1}\n', "utf8");
      const r = runVerifyStage0(dir, ["--only=key-registry"]);
      assert.notEqual(r.status, 0);
      assert.match(r.output, /Signature artifacts present while trust\/key_registry\.json is AWAITING_OWNER_HARDWARE_CEREMONY/);
    });

    // Full ed25519-sk UP+UV ceremony verifies automatically with NO --verify-signatures flag
    withStage0Fixture(trustFiles, (dir) => {
      const prereg: unknown = JSON.parse(fs.readFileSync(path.join(dir, "step0/PREREGISTRATION.json"), "utf8"));
      const primary = createSoftwareSecurityKey();
      const backup = createSoftwareSecurityKey();
      const ceremonyTime = parseUtcTimestamp("2026-12-21T09:00:00Z");
      const documents = buildCeremonyDocuments({
        editorId: "owner",
        principal: "owner@latestbreaking.test",
        primaryPublicKey: primary.publicKeyLine,
        backupPublicKey: backup.publicKeyLine,
        preregistration: prereg,
        nowUtc: ceremonyTime,
      });
      installCeremonyDocuments({
        repoRoot: dir,
        documents,
        registrySignatureArmor: primary.sign(documents.registryMessage, R3_10_CONTROL_NAMESPACE),
        preregistrationSignatureArmor: primary.sign(documents.preregistrationMessage, R3_10_CONTROL_NAMESPACE),
        nowUtc: ceremonyTime,
      });

      const ok = runVerifyStage0(dir, ["--only=key-registry"]);
      assert.equal(ok.status, 0, ok.output);

      // Tampering UV bit to UP-only (0x01) fails closed automatically
      const sigPath = path.join(dir, "trust/key_registry.sig.json");
      const originalSig = fs.readFileSync(sigPath, "utf8");
      fs.writeFileSync(
        sigPath,
        JSON.stringify(
          {
            schemaVersion: 1,
            algorithm: "ed25519-sk-fido-up-uv",
            signature: primary.sign(documents.registryMessage, R3_10_CONTROL_NAMESPACE, 0x01),
          },
          null,
          2,
        ),
        "utf8",
      );
      const uvFail = runVerifyStage0(dir, ["--only=key-registry"]);
      assert.notEqual(uvFail.status, 0);
      assert.match(uvFail.output, /fido_uv_missing/);
      fs.writeFileSync(sigPath, originalSig, "utf8");

      // Tampering PREREGISTRATION.sig.json fails closed automatically
      const preregSigPath = path.join(dir, "step0/PREREGISTRATION.sig.json");
      const originalPreregSig = fs.readFileSync(preregSigPath, "utf8");
      fs.writeFileSync(
        preregSigPath,
        JSON.stringify(
          {
            schemaVersion: 1,
            algorithm: "ed25519-sk-fido-up-uv",
            signature: backup.sign(documents.preregistrationMessage, R3_10_CONTROL_NAMESPACE),
          },
          null,
          2,
        ),
        "utf8",
      );
      const preregFail = runVerifyStage0(dir, ["--only=key-registry"]);
      assert.notEqual(preregFail.status, 0);
      assert.match(preregFail.output, /owner signature on step0\/PREREGISTRATION\.json failed/);
      fs.writeFileSync(preregSigPath, originalPreregSig, "utf8");

      // Removing active key from trust/editors.allowed_signers fails closed
      fs.writeFileSync(path.join(dir, "trust/editors.allowed_signers"), "# emptied\n", "utf8");
      const allowedFail = runVerifyStage0(dir, ["--only=key-registry"]);
      assert.notEqual(allowedFail.status, 0);
      assert.match(allowedFail.output, /editors\.allowed_signers missing active ed25519-sk key/);
    });

    // Full ed25519-rfc8032 owner root verifies automatically and catches tampering
    withStage0Fixture(trustFiles, (dir) => {
      const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
      const spkiPem = publicKey.export({ type: "spki", format: "pem" }).toString();
      const ownerRoot = { algorithm: "ed25519-rfc8032" as const, publicKey: spkiPem };
      const nowUtc = parseUtcTimestamp("2026-12-21T09:00:00Z");
      const notBefore = parseUtcTimestamp("2026-12-21T09:10:00Z");
      const registry: KeyRegistryDocument = {
        schema_version: 1,
        purpose: KEY_REGISTRY_PURPOSE,
        sequence: 1,
        activation_delay_seconds: 600,
        signing_mode: "ed25519-rfc8032",
        fido_required_flags_mask: 5,
        owner_root_key_fingerprint: ownerRootFingerprint(ownerRoot),
        status: "ACTIVE",
        updated_at: nowUtc,
        keys: [
          {
            keyId: "owner-rfc8032-k1",
            editorId: "owner",
            principal: "owner@latestbreaking.test",
            role: "owner",
            algorithm: "ed25519-rfc8032",
            publicKey: spkiPem,
            addedAt: nowUtc,
            notBefore,
            revokedAt: null,
          },
        ],
      };
      const prereg: unknown = JSON.parse(fs.readFileSync(path.join(dir, "step0/PREREGISTRATION.json"), "utf8"));
      const signDoc = (message: Buffer): OwnerDocumentSignature => ({
        schemaVersion: 1,
        algorithm: "ed25519-rfc8032",
        signature: crypto.sign(null, message, privateKey).toString("base64"),
      });
      fs.writeFileSync(path.join(dir, "trust/owner_root.json"), JSON.stringify({
        schema_version: 1,
        purpose: "latestbreaking/r3.10/owner-root",
        minimum_registry_sequence: 1,
        owner_root: ownerRoot,
      }, null, 2));
      fs.writeFileSync(path.join(dir, "trust/key_registry.json"), JSON.stringify(registry, null, 2));
      fs.writeFileSync(path.join(dir, "trust/key_registry.sig.json"), JSON.stringify(signDoc(buildOwnerDocumentMessage(KEY_REGISTRY_PURPOSE, registry)), null, 2));
      fs.writeFileSync(path.join(dir, "step0/PREREGISTRATION.sig.json"), JSON.stringify(signDoc(buildOwnerDocumentMessage(PREREGISTRATION_PURPOSE, prereg)), null, 2));

      const ok = runVerifyStage0(dir, ["--only=key-registry"]);
      assert.equal(ok.status, 0, ok.output);

      // Tampering key_registry.json fails closed
      editFile(dir, "trust/key_registry.json", (s) => s.replace('"editorId": "owner"', '"editorId": "attacker"'));
      const bad = runVerifyStage0(dir, ["--only=key-registry"]);
      assert.notEqual(bad.status, 0);
      assert.match(bad.output, /owner signature on trust\/key_registry\.json failed/);
    });
  });

  it("proves 1:1 parity between step0/PREREGISTRATION.json, packages/step0-gate, and Wave 1 + Wave 2 utility slugs", () => {
    const prereg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "step0/PREREGISTRATION.json"), "utf8")) as {
      readonly statistical_gate: {
        readonly prior_med_usd: number;
        readonly prior_sd_log: number;
        readonly grid_points: number;
        readonly grid_min_usd: number;
        readonly grid_max_usd: number;
        readonly interim_look_days: readonly number[];
        readonly final_look_day: number;
        readonly incident_extension_cap_day: number;
        readonly incident_extension_trigger_days: number;
        readonly interim_pass_p5: number;
        readonly interim_fail_p5: number;
        readonly final_pass_p5: number;
        readonly final_pass_p35: number;
        readonly min_us_pvs: number;
        readonly min_qualifying_weeks: number;
        readonly min_week_us_pvs: number;
        readonly ivt_lag_hours: number;
        readonly ivt_deduction_flag_threshold_pct: number;
      };
      readonly cohorts: {
        readonly utility: { readonly pages: ReadonlyArray<{ readonly wave: number; readonly slug: string }> };
      };
    };

    const g = prereg.statistical_gate;
    assert.equal(STEP0_PREREGISTERED_PRIOR_MED_USD, g.prior_med_usd);
    assert.equal(STEP0_PREREGISTERED_PRIOR_SD_LOG, g.prior_sd_log);
    assert.equal(STEP0_GRID_POINTS, g.grid_points);
    assert.equal(STEP0_GRID_MIN_USD, g.grid_min_usd);
    assert.equal(STEP0_GRID_MAX_USD, g.grid_max_usd);
    assert.deepEqual([...STEP0_INTERIM_LOOK_DAYS], [...g.interim_look_days]);
    assert.equal(STEP0_FINAL_LOOK_DAY, g.final_look_day);
    assert.equal(STEP0_INCIDENT_EXTENSION_CAP_DAY, g.incident_extension_cap_day);
    assert.equal(STEP0_INCIDENT_EXTENSION_TRIGGER_DAYS, g.incident_extension_trigger_days);
    assert.equal(STEP0_INTERIM_PASS_P5, g.interim_pass_p5);
    assert.equal(STEP0_INTERIM_FAIL_P5, g.interim_fail_p5);
    assert.equal(STEP0_FINAL_PASS_P5, g.final_pass_p5);
    assert.equal(STEP0_FINAL_PASS_P35, g.final_pass_p35);
    assert.equal(STEP0_MIN_US_PVS, g.min_us_pvs);
    assert.equal(STEP0_MIN_QUALIFYING_WEEKS, g.min_qualifying_weeks);
    assert.equal(STEP0_MIN_WEEK_US_PVS, g.min_week_us_pvs);
    assert.equal(STEP0_IVT_LAG_DAYS * 24, g.ivt_lag_hours);
    assert.equal(STEP0_IVT_FLAG_THRESHOLD_PCT, g.ivt_deduction_flag_threshold_pct);

    const preregWave1 = prereg.cohorts.utility.pages.filter((p) => p.wave === 1).map((p) => p.slug);
    const preregWave2 = prereg.cohorts.utility.pages.filter((p) => p.wave === 2).map((p) => p.slug);
    const catalogWave1 = WAVE1_UTILITY_PAGES.map((p) => p.urlPath.replace(/^\/tools\//, ""));
    const catalogWave2 = WAVE2_UTILITY_PAGES.map((p) => p.urlPath.replace(/^\/tools\//, ""));
    assert.equal(preregWave1.length, 15);
    assert.equal(preregWave2.length, 15);
    assert.deepEqual([...catalogWave1].sort(), [...preregWave1].sort());
    assert.deepEqual([...catalogWave2].sort(), [...preregWave2].sort());
  });
});
