import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildSite,
  loadAttributions,
  loadPageSignaturesFromDir,
  parseKeyRegistryDocument,
  parsePageSignatureEnvelope,
  urlPathToSignatureFilename,
  WAVE1_UTILITY_PAGES,
} from "../../packages/compiler/src/index.ts";
import { controlObjectKey, KILL_SHEET, TOMBSTONES, type KillSheetPayload } from "../../packages/contracts/src/controlPlane.ts";
import { parseUtcTimestamp } from "../../packages/contracts/src/types.ts";
import type { SignedControlRecord } from "../../packages/signing/src/controlRecord.ts";
import { signPageFieldsRfc8032 } from "../../packages/signing/src/verify.ts";
import { buildEdgeWorker } from "../../scripts/build-worker.ts";
import { findEnvironmentDrift, findProtectionDrift, protectionUpdate, type ExpectedEnvironment } from "../../scripts/check-branch-protection.ts";
import { classifyChangedFile, evaluateGatePr, listChangedFilesNoRenames } from "../../scripts/check-gate-pr.ts";
import { buildSbom, componentsFromLockfile } from "../../scripts/generate-sbom.ts";
import { nextKillSheet, nextTombstones } from "../../scripts/kill-ads.ts";
import { loadControlHistory, signNextControlRecord, writeControlRecord } from "../../scripts/lib/controlHistory.ts";
import { buildIndexNowPayload, changedPaths, submitIndexNow } from "../../scripts/ping-indexnow.ts";
import { edgeManifestPayload } from "../../scripts/sign-edge-manifest.ts";
import { acceptPageSignature, loadSignablePage, preparePageSignature } from "../../scripts/sign-page.ts";
import { compressionProblem, isCutByTakedown, liveFiles, mentionsRemoved, verifyLiveCalculatorHeaders } from "../../scripts/verify-t53-live.ts";
import { createEphemeralSigningContext, signablePage } from "../helpers/signingFixture.ts";

function withTempDir<T>(run: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-cli-"));
  const cleanUp = (): void => fs.rmSync(dir, { recursive: true, force: true });
  let result: T;
  try {
    result = run(dir);
  } catch (err) {
    cleanUp();
    throw err;
  }
  if (result instanceof Promise) return result.finally(cleanUp) as T;
  cleanUp();
  return result;
}

const OPEN: KillSheetPayload = { globalKilled: false, killedPaths: [], reason: "open" };

describe("kill-ads", () => {
  it("never drops an earlier kill, and never lifts the global stop by accident", () => {
    const both = nextKillSheet(nextKillSheet(OPEN, { mode: "slug", path: "/news/a" }, "x"), { mode: "slug", path: "/news/b" }, "x");
    assert.deepEqual(both.killedPaths, ["/news/a", "/news/b"]);
    const stopped = nextKillSheet(both, { mode: "global" }, "x");
    assert.deepEqual([stopped.globalKilled, stopped.killedPaths], [true, both.killedPaths]);
    assert.equal(nextKillSheet(stopped, { mode: "slug", path: "/news/c" }, "x").globalKilled, true);
    assert.deepEqual(nextKillSheet(stopped, { mode: "lift" }, "x").killedPaths, both.killedPaths);
    assert.deepEqual(nextKillSheet(both, { mode: "lift_slug", path: "/news/a" }, "x").killedPaths, ["/news/b"]);
    assert.throws(() => nextKillSheet(OPEN, { mode: "lift_slug", path: "/news/a" }, "x"), /not killed/);
    assert.throws(() => nextKillSheet(OPEN, { mode: "global" }, " "), /reason/);
    for (const bad of ["news/a", "C:/Program Files/Git/news/a", "/news/a?x=1", "/News/A", "//evil"]) {
      assert.throws(() => nextKillSheet(OPEN, { mode: "slug", path: bad }, "x"), /Not a site path/, bad);
    }
  });

  it("adds takedowns to the earlier ones and refuses a repeat", () => {
    const nowUtc = parseUtcTimestamp("2026-12-21T12:00:00Z");
    const first = nextTombstones(TOMBSTONES.baseline, { path: "/news/a", reason: "x", sequence: 1, nowUtc }).payload;
    const second = nextTombstones(first, { path: "/news/b", reason: "x", sequence: 2, nowUtc }).payload;
    assert.deepEqual(Object.keys(second.tombstones), ["/news/a", "/news/b"]);
    assert.throws(() => nextTombstones(second, { path: "/news/a", reason: "x", sequence: 3, nowUtc }), /already/);
  });

  it("derives sequence, state and delay from the verified local copy of the bucket", () => {
    withTempDir((stateDir) => {
      const { owner } = createEphemeralSigningContext();
      const at = (time: string) => parseUtcTimestamp(`2026-12-21T${time}Z`);
      const load = (nowUtc: ReturnType<typeof at>, genesis = false, publicKeyPem = owner.publicKey) =>
        loadControlHistory({ kind: KILL_SHEET, stateDir, publicKeyPem, nowUtc, genesis });
      const issue = (nowUtc: ReturnType<typeof at>, payload: KillSheetPayload, genesis = false): SignedControlRecord<KillSheetPayload> => {
        const record = signNextControlRecord({
          kind: KILL_SHEET,
          history: load(nowUtc, genesis),
          payload,
          nowUtc,
          keyId: "k",
          privateKeyPem: owner.privateKey,
          publicKeyPem: owner.publicKey,
        });
        writeControlRecord(stateDir, KILL_SHEET, record);
        return record;
      };

      assert.throws(() => load(at("10:00:00")), /--genesis/);
      const opening = issue(at("10:00:00"), OPEN, true);
      assert.deepEqual([opening.sequence, opening.riskDirection, opening.notBefore], [1, "risk_increasing", "2026-12-21T10:10:00.000Z"]);
      assert.equal(load(at("10:09:00")).inForce.globalKilled, true);
      assert.equal(load(at("10:10:00")).inForce.globalKilled, false);
      assert.throws(() => load(at("10:10:00"), true), /already holds/);

      const kill = issue(at("11:00:00"), { ...OPEN, killedPaths: ["/news/a"] });
      assert.deepEqual([kill.sequence, kill.riskDirection, kill.notBefore], [2, "risk_decreasing", kill.signedAt]);
      const lift = issue(at("12:00:00"), OPEN);
      assert.equal(lift.riskDirection, "risk_increasing");
      // The lift is pending. Repeating the kill is safe against the live state but not against the lift.
      assert.equal(issue(at("12:01:00"), { ...OPEN, killedPaths: ["/news/a"] }).riskDirection, "risk_decreasing");

      assert.throws(() => writeControlRecord(stateDir, KILL_SHEET, kill), /EEXIST/, "records are create-only");
      assert.throws(() => load(at("13:00:00"), false, createEphemeralSigningContext().owner.publicKey), /invalid_signature/);
      const second = path.join(stateDir, controlObjectKey(KILL_SHEET.prefix, 2));
      fs.renameSync(second, `${second}.bak`);
      assert.throws(() => load(at("13:00:00")), /Sequence gap/);
    });
  });

  it("runs from the command line and exits 2 on wrong usage", () => {
    withTempDir((dir) => {
      const { owner } = createEphemeralSigningContext();
      const publicKeyFile = path.join(dir, "k.pub");
      fs.writeFileSync(publicKeyFile, owner.publicKey);
      // SIG-03: the ephemeral private key goes through standard input and never touches the disk.
      const run = (...args: string[]) =>
        spawnSync(
          process.execPath,
          ["scripts/kill-ads.ts", ...args, "--state-dir", dir, "--private-key-file", "-", "--public-key-file", publicKeyFile],
          { encoding: "utf8", input: owner.privateKey },
        );
      assert.equal(run("--reason", "x").status, 2);
      assert.equal(run("--global", "--lift", "--reason", "x").status, 2);
      assert.equal(run("--global").status, 2);
      assert.equal(run("--takedown", "/news/a", "--reason", "legal").status, 1, "no local state and no --genesis");
      const ok = run("--takedown", "/news/a", "--reason", "legal", "--genesis");
      assert.equal(ok.status, 0, ok.stderr);
      const record = JSON.parse(fs.readFileSync(path.join(dir, controlObjectKey(TOMBSTONES.prefix, 1)), "utf8")) as { payload: { tombstones: object } };
      assert.deepEqual(Object.keys(record.payload.tombstones), ["/news/a"]);
      assert.ok(fs.existsSync(path.join(dir, "journal", "tombstone-1.json")));
    });
  });
});

describe("sign-page and sign-edge-manifest", () => {
  it("signs a finished page, and the next build carries its ads into the manifest", async () => {
    await withTempDir(async (dir) => {
      const ctx = createEphemeralSigningContext();
      const page = signablePage(WAVE1_UTILITY_PAGES[0]!);
      const draft = WAVE1_UTILITY_PAGES[1]!;
      const common = { repoRoot: process.cwd(), pages: [page, draft], nowUtc: ctx.nowUtc };
      const built = await buildSite({ ...common, outDir: path.join(dir, "unsigned") });
      const load = (urlPath: string) => loadSignablePage({ buildManifest: built.manifest, distDir: built.outDir, pages: common.pages, urlPath });

      assert.throws(() => load(draft.urlPath), /not ready to sign/);
      assert.throws(() => load("/tools/nope"), /not in the build/);
      const signable = load(page.urlPath);
      assert.throws(() => preparePageSignature(signable, ctx.keyRegistry, "nobody", ctx.nowUtc), /not in the key registry/);
      const fields = preparePageSignature(signable, ctx.keyRegistry, ctx.editorKeyId, ctx.nowUtc);
      assert.deepEqual([fields.editorId, fields.authorId, fields.reviewerId], ["editor-1", "author-1", "reviewer-1"]);
      const envelope = signPageFieldsRfc8032(fields, ctx.editor.privateKey);
      assert.throws(() => acceptPageSignature(signable, ctx.keyRegistry, { ...envelope, reviewerId: "x" }, ctx.nowUtc), /Signature refused/);
      assert.equal(acceptPageSignature(signable, ctx.keyRegistry, envelope, ctx.nowUtc), envelope);

      const signatures = path.join(dir, "signatures");
      fs.mkdirSync(signatures);
      fs.writeFileSync(path.join(signatures, urlPathToSignatureFilename(page.urlPath)), JSON.stringify(envelope));
      const signedSite = await buildSite({
        ...common,
        outDir: path.join(dir, "signed"),
        signaturesByUrlPath: loadPageSignaturesFromDir(signatures),
        keyRegistry: ctx.keyRegistry,
      });
      const payload = edgeManifestPayload(signedSite.manifest);
      assert.equal(payload.pages[page.urlPath]!.monetization, "signed_ads");
      assert.equal(payload.pages[draft.urlPath]!.monetization, "ad_free");
      assert.equal(payload.pages[page.urlPath]!.htmlSha256, signedSite.manifest.pages[0]!.htmlSha256);
      assert.deepEqual(Object.keys(payload.calculatorFrames).length, 2);

      // A second record for the same page is ambiguous, and an edited build is stale.
      fs.writeFileSync(path.join(signatures, "copy.sig.json"), JSON.stringify(envelope));
      assert.throws(() => loadPageSignaturesFromDir(signatures), /Two signature records/);
      const { htmlObjectKey, sameOriginAssets } = built.manifest.pages[0]!;
      assert.equal(sameOriginAssets.length, 3);
      const signedFiles = [path.join(built.htmlDir, htmlObjectKey), ...sameOriginAssets.map((a) => path.join(a.path.endsWith(".html") ? built.htmlDir : built.assetsDir, a.path))];
      for (const file of signedFiles) {
        const original = fs.readFileSync(file);
        fs.appendFileSync(file, " ");
        assert.throws(() => load(page.urlPath), /differs from build-manifest/, file);
        fs.writeFileSync(file, original);
      }
      assert.doesNotThrow(() => load(page.urlPath));
    });
  });

  it("rejects incomplete signature records", () => {
    assert.throws(() => parsePageSignatureEnvelope({}), /schema version or purpose/);
    assert.throws(() => parsePageSignatureEnvelope([]), /JSON object/);
  });

  it("reads trust files strictly: wrong types, unknown fields and gaps are errors", () => {
    const { registryDocument } = createEphemeralSigningContext();
    const [key] = registryDocument.keys;
    assert.deepEqual(parseKeyRegistryDocument(JSON.parse(JSON.stringify(registryDocument))), registryDocument);
    assert.doesNotThrow(() => parseKeyRegistryDocument(JSON.parse(fs.readFileSync("trust/key_registry.json", "utf8"))));
    const { revokedAt: _revokedAt, ...keyWithoutRevocation } = key!;
    const bad: ReadonlyArray<[object, RegExp]> = [
      [{ sequence: "1" }, /integer 'sequence'/],
      [{ sequence: 1.5 }, /integer 'sequence'/],
      [{ status: "active" }, /invalid 'status'/],
      [{ fido_required_flags_mask: 1 }, /invalid 'fido_required_flags_mask'/],
      [{ updated_at: "yesterday" }, /RFC 3339/],
      [{ keys: {} }, /'keys' list/],
      [{ keys: [{ ...key, role: "admin" }] }, /invalid 'role'/],
      [{ keys: [keyWithoutRevocation] }, /missing 'revokedAt'/],
      [{ keys: [{ ...key, note: "x" }] }, /unknown fields: note/],
      [{ extra: true }, /unknown fields: extra/],
    ];
    for (const [change, message] of bad) assert.throws(() => parseKeyRegistryDocument({ ...registryDocument, ...change }), message);
  });

  it("accepts only reviewers the owner has registered (R3.13)", () => {
    withTempDir((root) => {
      const write = (file: string, value: unknown): void => {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), JSON.stringify(value));
      };
      const byline = { author_id: "a", author_name: "A", reviewer_id: "r", reviewer_name: "R", reviewer_credentials: "CPA" };
      write("content/attributions.json", { pages: { "/tools/x": byline } });
      write("ops/compliance/R3.13-ymyl-reviewers.json", { status: "ACTIVE", reviewers: [{ reviewer_id: "r", registered_at: null }] });
      assert.throws(() => loadAttributions(root), /unregistered reviewer/);
      write("ops/compliance/R3.13-ymyl-reviewers.json", { status: "ACTIVE", reviewers: [{ reviewer_id: "r", registered_at: "not-a-timestamp" }] });
      assert.throws(() => loadAttributions(root), /Invalid RFC 3339 UTC timestamp/);
      write("ops/compliance/R3.13-ymyl-reviewers.json", { status: "ACTIVE", reviewers: [{ reviewer_id: "r", registered_at: "2026-12-21T00:00:00Z" }] });
      assert.equal(loadAttributions(root).get("/tools/x")?.kind, "named");
      write("content/attributions.json", { pages: { "/tools/x": { ...byline, author_id: "r" } } });
      assert.throws(() => loadAttributions(root), /reviewer must not equal author/);
      write("content/attributions.json", { pages: { "/tools/x": { ...byline, author_name: "r" } } });
      assert.throws(() => loadAttributions(root), /reviewer must not equal author/);
    });
    assert.equal(loadAttributions(process.cwd()).size, 0, "no real reviewer is registered yet");
  });
});

describe("ping-indexnow", () => {
  const indexNowKey = "abc1234567890def";

  it("builds one valid submission and reports refusals", async () => {
    const payload = buildIndexNowPayload({ canonicalOrigin: "https://latestbreaking.com", indexNowKey, urlPaths: ["/", "/tools/a", "/tools/a?x=1"] });
    assert.deepEqual(payload.urlList, ["https://latestbreaking.com/", "https://latestbreaking.com/tools/a"]);
    assert.equal(payload.keyLocation, `https://latestbreaking.com/${indexNowKey}.txt`);
    for (const bad of [
      { canonicalOrigin: "http://latestbreaking.com", indexNowKey, urlPaths: ["/"] },
      { canonicalOrigin: "https://user:pass@latestbreaking.com", indexNowKey, urlPaths: ["/"] },
      { canonicalOrigin: "https://latestbreaking.com", indexNowKey: "short", urlPaths: ["/"] },
      { canonicalOrigin: "https://latestbreaking.com", indexNowKey, urlPaths: ["//evil.example/"] },
      { canonicalOrigin: "https://latestbreaking.com", indexNowKey, urlPaths: [] },
    ]) {
      assert.throws(() => buildIndexNowPayload(bad), JSON.stringify(bad));
    }
    assert.deepEqual(changedPaths({ releaseId: "a", replaced: null, added: ["/news/new"], changed: ["/"], removed: ["/news/old"] }), ["/news/new", "/", "/news/old"]);
    const submit = (status: number) => submitIndexNow({ payload, fetchFn: async () => new Response("", { status }) });
    assert.equal((await submit(202)).ok, true);
    assert.equal((await submit(403)).ok, false);
    await assert.rejects(
      () => submitIndexNow({ payload, endpoint: "http://api.indexnow.org/indexnow", fetchFn: async () => new Response("", { status: 200 }) }),
      /https:/,
    );
  });

  it("has its key file in the build when the key is set", async () => {
    await withTempDir(async (outDir) => {
      const common = { repoRoot: process.cwd(), pages: [], outDir: path.join(outDir, "d") };
      const { assetsDir } = await buildSite({ ...common, indexNowKey });
      assert.equal(fs.readFileSync(path.join(assetsDir, `${indexNowKey}.txt`), "utf8"), indexNowKey);
      await assert.rejects(() => buildSite({ ...common, indexNowKey: "../../x" }), /IndexNow key/);
    });
  });
});

describe("build-worker", () => {
  it("bundles the Worker with no Node imports, within 100 KB", async () => {
    await withTempDir(async (dir) => {
      const built = await buildEdgeWorker(process.cwd(), dir);
      assert.ok(built.bytes > 1000 && built.bytes <= 100 * 1024);
      assert.ok(!/from\s*["']node:/.test(fs.readFileSync(built.outFile, "utf8")));
    });
  });
});

describe("generate-sbom", () => {
  const lockfile = fs.readFileSync("pnpm-lock.yaml", "utf8");

  it("lists every locked package with its version and hash", () => {
    const components = componentsFromLockfile(lockfile);
    const { devDependencies } = JSON.parse(fs.readFileSync("package.json", "utf8")) as { devDependencies: Record<string, string> };
    for (const [name, version] of Object.entries(devDependencies)) {
      const found = components.find((c) => c.purl === `pkg:npm/${name.replace("@", "%40")}@${version}`);
      assert.ok(found, name);
      assert.match(found.hashes[0].content, /^[0-9a-f]{128}$/);
      assert.ok(lockfile.includes(Buffer.from(found.hashes[0].content, "hex").toString("base64")), name);
    }
    assert.equal(new Set(components.map((c) => c["bom-ref"])).size, components.length);
    assert.equal(components.find((c) => c.name === "node")?.group, "@types");
  });

  it("fails when it cannot read an entry", () => {
    assert.throws(() => componentsFromLockfile(lockfile.replace("resolution: {integrity:", "resolution: {tarball:")), /Read \d+ of \d+/);
    assert.throws(() => componentsFromLockfile("lockfileVersion: '9.0'\n"), /no packages section/);
  });

  it("has the fields GitHub needs to recognize CycloneDX", () => {
    const sbom = buildSbom({ lockfile, name: "x", version: "1", timestamp: "2026-12-23T00:00:00Z", serialNumber: "urn:uuid:1" });
    assert.deepEqual([sbom.bomFormat, sbom.specVersion, sbom.serialNumber], ["CycloneDX", "1.6", "urn:uuid:1"]);
  });
});

describe("verify-t53-live", () => {
  it("wants ad-free pages compressed, and leaves pages with ads to no-transform", () => {
    const problem = (headers: Record<string, string>, ads = false): string | null => compressionProblem(new Headers(headers), ads);
    for (const encoding of ["br", "gzip", "zstd"]) assert.equal(problem({ "Content-Encoding": encoding, "Cache-Control": "public, max-age=60" }), null);
    assert.match(problem({ "Cache-Control": "public, max-age=60" }) ?? "", /uncompressed/);
    assert.match(problem({ "Content-Encoding": "identity" }) ?? "", /uncompressed/);
    assert.match(problem({ "Content-Encoding": "br", "Cache-Control": "public, max-age=60, no-transform" }) ?? "", /EDGE-03/);
    assert.equal(problem({ "Cache-Control": "private, no-cache, no-transform" }, true), null);
  });

  it("checks live calculator frame sandbox CSP and asset headers (C6 / A5 / F19)", () => {
    const origin = "https://latestbreaking.com";
    const slug = "federal-income-tax-brackets";
    const framePath = `/tools/calc/${slug}/frame.html`;
    const own = `${origin}/tools/calc/${slug}/`;
    const validFrame = {
      "Content-Security-Policy": `sandbox allow-scripts; default-src 'none'; script-src ${own}; style-src ${own}; img-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors ${origin}`,
      "Cross-Origin-Resource-Policy": "same-origin",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "public, max-age=300, no-transform",
    };
    assert.deepEqual(verifyLiveCalculatorHeaders(framePath, origin, new Headers(validFrame)), []);
    assert.ok(verifyLiveCalculatorHeaders(framePath, origin, new Headers({ ...validFrame, "Content-Security-Policy": validFrame["Content-Security-Policy"].replace("img-src 'none'", "img-src 'self'") })).length > 0);
    assert.ok(verifyLiveCalculatorHeaders(framePath, origin, new Headers({ ...validFrame, "Integrity-Policy": "blocked-destinations=(script)" })).length > 0);
    assert.ok(verifyLiveCalculatorHeaders(framePath, origin, new Headers({ ...validFrame, "Cross-Origin-Resource-Policy": "cross-origin" })).length > 0);
    assert.ok(verifyLiveCalculatorHeaders(framePath, origin, new Headers({ ...validFrame, "Referrer-Policy": "strict-origin" })).length > 0);
    assert.ok(verifyLiveCalculatorHeaders(framePath, origin, new Headers({ ...validFrame, "Cache-Control": "public, max-age=300" })).length > 0);

    const assetPath = `/tools/calc/${slug}/calc.deadbeef.js`;
    const validAsset = {
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "X-Content-Type-Options": "nosniff",
    };
    assert.deepEqual(verifyLiveCalculatorHeaders(assetPath, origin, new Headers(validAsset)), []);
    assert.ok(verifyLiveCalculatorHeaders(assetPath, origin, new Headers({ ...validAsset, "Access-Control-Allow-Origin": origin })).length > 0);
    assert.ok(verifyLiveCalculatorHeaders(assetPath, origin, new Headers({ ...validAsset, "Cross-Origin-Resource-Policy": "same-origin" })).length > 0);
    assert.ok(verifyLiveCalculatorHeaders(assetPath, origin, new Headers({ ...validAsset, "Integrity-Policy": "blocked-destinations=(script)" })).length > 0);
    assert.ok(verifyLiveCalculatorHeaders(assetPath, origin, new Headers({ ...validAsset, "X-Content-Type-Options": "" })).length > 0);
    assert.deepEqual(verifyLiveCalculatorHeaders("/robots.txt", origin, new Headers()), []);
  });
});

describe("verify-t53-live on files and takedowns", () => {
  it("covers every file of a release, feeds, calendars and the sitemap included", async () => {
    await withTempDir(async (outDir) => {
      const { manifest } = await buildSite({ repoRoot: process.cwd(), outDir: path.join(outDir, "d") });
      const files = liveFiles(manifest);
      for (const urlPath of ["/sitemap.xml", "/robots.txt", "/feeds/news.atom", "/feeds/tools.atom", "/icon.svg", manifest.adBootPath]) assert.ok(files.has(urlPath), urlPath);
      assert.ok([...files.keys()].some((f) => f.endsWith(".ics")));
      assert.ok(manifest.pages.flatMap((p) => p.sameOriginAssets).every((a) => files.get(a.path) === a.sha256));
      assert.equal(files.size, manifest.files.length - 1 + Object.keys(manifest.calculatorFrames).length, "all but ads.txt, which the Worker writes");

      const urlPath = manifest.pages.find((p) => p.cohort === "news")!.urlPath;
      const taken = { ...manifest, removedPaths: [urlPath] };
      assert.deepEqual(["/news/", "/sitemap.xml", "/tools/federal-income-tax-brackets", "/robots.txt"].map((p) => isCutByTakedown(taken, p)), [true, true, false, false]);
      assert.equal(isCutByTakedown({ ...taken, pages: taken.pages.filter((p) => p.urlPath !== urlPath) }, "/news/"), false, "a build that knows of it has its exact bytes");
      assert.equal(mentionsRemoved(`<a href="${urlPath}">`, [urlPath]).length, 1);
      assert.equal(mentionsRemoved(`<a href="${urlPath}-2">`, [urlPath]).length, 0);
      assert.equal(mentionsRemoved('<a href="/news/v1X0">', ["/news/v1.0"]).length, 0);
      assert.equal(mentionsRemoved('<a href="/news/v1.0">', ["/news/v1.0"]).length, 1);
    });
  });
});

describe("scripts in jobs that install no packages", () => {
  it("reach only Node's own modules and files in the repository", () => {
    // The jobs that hold deploy secrets, the 6-hour monitor and the drift check run without node_modules.
    const seen = new Set<string>();
    const visit = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      const code = fs.readFileSync(file, "utf8");
      for (const [statement, target] of code.matchAll(/^(?:import (?=")|(?:import|export)\b(?! type\b)[^;]*?\bfrom )"([^"]+)";/gms)) {
        if (target!.startsWith(".")) visit(path.join(path.dirname(file), target!));
        else assert.ok(target!.startsWith("node:"), `${file} needs a package: ${statement}`);
      }
    };
    const names = ["deploy-edge", "ping-indexnow", "verify-t53-live", "check-branch-protection", "check-gate-pr", "audit-cf-zone", "source-watch-issue", "weekly-pageviews", "rollback", "takedown", "overlay-content", "live-release", "pageview-archive", "sign-edge-manifest", "ping-websub", "owner-key-ceremony"];
    for (const name of names) visit(path.join("scripts", `${name}.ts`));
    visit(path.join("scripts", "verify-stage0.mjs"));
    for (const expected of ["packages/signing/canonical.ts", "packages/compiler/src/takedowns.ts", "packages/compiler/src/trustStore.ts", "edge/worker/src/markerTransform.ts"]) {
      assert.ok(seen.has(path.normalize(expected)), `${expected} was not followed`);
    }
  });
});

describe("check-gate-pr (AGT-03 / T-62)", () => {
  it("blocks same-PR gate + product edits and unlabeled gate PRs across all governance surfaces", () => {
    const gatePaths = [
      "gates/registry.yaml",
      "tests/gates/t53.spec.ts",
      "tests/integration/layout-browser.spec.ts",
      "tests/helpers/edgeHarness.ts",
      ".npmrc",
      ".nvmrc",
      "package.json",
      "pnpm-lock.yaml",
      "scripts/verify-stage0.mjs",
      "scripts/verify-t53-live.ts",
      "scripts/check-gate-pr.ts",
      "trust/key_registry.json",
      "step0/PREREGISTRATION.json",
      "SPEC_AMENDMENT_2026-12-20.md",
      ".github/workflows/stage0-governance.yml",
      "CODEOWNERS",
      "ops/secrets.yaml",
      "ops/dependencies.md",
      "ops/compliance/R3.15-counsel-and-insurance-checklist.md",
      "ops/alerts/step0-alerts.yaml",
    ];
    for (const f of gatePaths) {
      assert.equal(classifyChangedFile(f), "gate", f);
      const mixed = evaluateGatePr([f, "packages/compiler/src/renderer.ts"], ["gate-change"]);
      assert.equal(mixed.ok, false, `mixed PR with ${f} must fail`);
      const unlabeled = evaluateGatePr([f], []);
      assert.equal(unlabeled.ok, false, `unlabeled gate PR with ${f} must fail`);
      const labeled = evaluateGatePr([f], ["gate-change"]);
      assert.equal(labeled.ok, true, `dedicated labeled gate PR with ${f} should pass`);
    }
    assert.equal(classifyChangedFile("packages/compiler/src/renderer.ts"), "product");
    assert.equal(classifyChangedFile("scripts/deploy-edge.ts"), "product");
    assert.equal(classifyChangedFile("tests/unit/ops-clis.spec.ts"), "other");
    assert.equal(evaluateGatePr(["packages/compiler/src/renderer.ts", "tests/unit/ops-clis.spec.ts"], []).ok, true);
    let capturedArgs: readonly string[] = [];
    const files = listChangedFilesNoRenames("base123", "head456", (file, args) => {
      assert.equal(file, "git");
      capturedArgs = args;
      return "gates/registry.yaml\npackages/compiler/src/renderer.ts\n";
    });
    assert.deepEqual(capturedArgs, ["diff", "--no-renames", "--name-only", "base123", "head456"]);
    assert.deepEqual(files, ["gates/registry.yaml", "packages/compiler/src/renderer.ts"]);
  });
});

describe("check-branch-protection", () => {
  type Settings = Record<string, Record<string, unknown>>;
  const expected = JSON.parse(fs.readFileSync("ops/branch-protection.json", "utf8")) as Settings;
  /** The shape GitHub returns when the live settings match. */
  const matching = (): Settings => ({
    ...Object.fromEntries(Object.entries(expected).flatMap(([k, v]) => (typeof v === "boolean" ? [[k, { enabled: v }]] : []))),
    required_pull_request_reviews: {
      ...expected["required_pull_request_reviews"],
      bypass_pull_request_allowances: { users: [], teams: [], apps: [] },
    },
    required_status_checks: { ...expected["required_status_checks"] },
  });

  it("sends GitHub the committed settings and nothing else", () => {
    const update = protectionUpdate(expected);
    assert.deepEqual(
      Object.keys(update).sort(),
      Object.keys(expected).filter((k) => k !== "$comment" && k !== "branch" && k !== "environments").sort(),
    );
    const reviews = { ...expected["required_pull_request_reviews"] };
    delete reviews["bypass_pull_request_allowances"];
    assert.deepEqual(update["required_pull_request_reviews"], reviews);
  });

  it("accepts a match and names each difference", () => {
    assert.deepEqual(findProtectionDrift(expected, matching()), []);
    const changes: ReadonlyArray<[RegExp, (live: Settings) => void]> = [
      [/enforce_admins/, (l) => (l["enforce_admins"] = { enabled: false })],
      [/allow_force_pushes/, (l) => (l["allow_force_pushes"] = { enabled: true })],
      [/lock_branch.*missing/, (l) => delete l["lock_branch"]],
      [/require_code_owner_reviews/, (l) => (l["required_pull_request_reviews"]!["require_code_owner_reviews"] = false)],
      [/1 apps may bypass/, (l) => (l["required_pull_request_reviews"]!["bypass_pull_request_allowances"] = { apps: [{ slug: "x" }] })],
      [/'verify-all' is not required/, (l) => (l["required_status_checks"]!["contexts"] = ["stage0-governance", "no-same-pr-gate-weakening", "osv-scanner"])],
      [/strict/, (l) => (l["required_status_checks"]!["strict"] = false)],
    ];
    for (const [message, change] of changes) {
      const live = matching();
      change(live);
      const drift = findProtectionDrift(expected, live);
      assert.equal(drift.length, 1, `${String(message)}: ${drift.join("; ")}`);
      assert.match(drift[0]!, message);
    }
    assert.ok(findProtectionDrift(expected, {}).length >= 10, "an empty answer is all drift");
  });

  it("wants every environment to accept main and nothing else", () => {
    const production: ExpectedEnvironment = { name: "production", branches: ["main"], needs_reviewer: true };
    const live = { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true }, protection_rules: [{ type: "required_reviewers" }, { type: "branch_policy" }] };
    const main = { branch_policies: [{ name: "main", type: "branch" }] };
    assert.deepEqual(findEnvironmentDrift(production, live, main), []);
    for (const [message, environment, policies] of [
      [/does not exist/, null, null],
      [/not limited to named branches/, { ...live, deployment_branch_policy: null }, main],
      [/not limited to named branches/, { ...live, deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } }, main],
      [/accepts branch:\*, branch:main/, live, { branch_policies: [...main.branch_policies, { name: "*", type: "branch" }] }],
      [/accepts tag:main/, live, { branch_policies: [{ name: "main", type: "tag" }] }],
      [/accepts nothing/, live, null],
      [/has no reviewer/, { ...live, protection_rules: [] }, main],
    ] as const) {
      assert.match(findEnvironmentDrift(production, environment, policies).join(), message);
    }
    const listed = expected["environments"] as unknown as readonly ExpectedEnvironment[];
    assert.ok(listed.length >= 7 && listed.every((e) => e.branches.join() === "main"));
  });
});
