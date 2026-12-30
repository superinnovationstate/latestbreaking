/**
 * Build, sign, publish and check over real HTTP: the site builder, both signing CLIs, the Worker and the
 * live T-53 check run together, with only Cloudflare itself replaced.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { handleWorkerFetch } from "../../edge/worker/src/index.ts";
import {
  buildNeutralPages,
  buildSite,
  FACT_SHEET_FIXTURE,
  WAVE1_UTILITY_PAGES,
  type BuildManifestPageEntry,
  type BuildSiteResult,
} from "../../packages/compiler/src/index.ts";
import { TOMBSTONES } from "../../packages/contracts/src/controlPlane.ts";
import type { PageSignatureEnvelope } from "../../packages/contracts/src/types.ts";
import { signPageFieldsRfc8032 } from "../../packages/signing/src/verify.ts";
import { nextKillSheet, nextTombstones } from "../../scripts/kill-ads.ts";
import { edgeManifestPayload } from "../../scripts/sign-edge-manifest.ts";
import { acceptPageSignature, loadSignablePage, preparePageSignature } from "../../scripts/sign-page.ts";
import { verifyLiveCalculatorHeaders, verifyLiveProductionPage } from "../../scripts/verify-t53-live.ts";
import { FIXTURE_NEWS_PAGES } from "../helpers/briefFixtures.ts";
import { createEdge, edgeRequest, KILL_NOTHING, PUBLISHER_ID, utcMinutesFromNow, type EdgeHarness } from "../helpers/edgeHarness.ts";
import { createEphemeralSigningContext, signablePage } from "../helpers/signingFixture.ts";

const utility = signablePage(WAVE1_UTILITY_PAGES[0]!);
const news = signablePage(FIXTURE_NEWS_PAGES[0]!);
const pages = [utility, news, FACT_SHEET_FIXTURE, ...buildNeutralPages()];

describe("End to end over HTTP", () => {
  let dir: string;
  let site: BuildSiteResult;
  let edge: EdgeHarness;
  let server: http.Server;
  let base: string;

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-e2e-"));
    const ctx = createEphemeralSigningContext();
    const common = { repoRoot: process.cwd(), pages, nowUtc: ctx.nowUtc };
    const unsigned = await buildSite({ ...common, outDir: path.join(dir, "unsigned") });
    const signatures = new Map<string, PageSignatureEnvelope>();
    for (const { urlPath } of [utility, news]) {
      const signable = loadSignablePage({ buildManifest: unsigned.manifest, distDir: unsigned.outDir, pages, urlPath });
      const fields = preparePageSignature(signable, ctx.keyRegistry, ctx.editorKeyId, ctx.nowUtc);
      const envelope = signPageFieldsRfc8032(fields, ctx.editor.privateKey);
      signatures.set(urlPath, acceptPageSignature(signable, ctx.keyRegistry, envelope, ctx.nowUtc));
    }
    site = await buildSite({ ...common, outDir: path.join(dir, "site"), signaturesByUrlPath: signatures, keyRegistry: ctx.keyRegistry });

    edge = createEdge(ctx);
    for (const entry of fs.readdirSync(site.htmlDir, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = path.join(entry.parentPath, entry.name);
      edge.html.objects.set(path.relative(site.htmlDir, file).replaceAll("\\", "/"), fs.readFileSync(file, "utf8"));
    }
    edge.manifests.add(edgeManifestPayload(site.manifest), 60);

    server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const headers = new Headers(Object.entries(req.headers).flatMap(([k, v]) => (typeof v === "string" ? [[k, v] as [string, string]] : [])));
      const method = req.method ?? "GET";
      const response = await handleWorkerFetch(
        edgeRequest(req.url ?? "/", {
          method,
          headers,
          country: headers.get("x-test-country") ?? "US",
          ...(method === "POST" ? { body: Buffer.concat(chunks) } : {}),
        }),
        edge.env,
      );
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address !== null && typeof address === "object");
    base = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const check = async (entry: BuildManifestPageEntry, init: RequestInit = {}, edit = (html: string): string => html) => {
    const res = await fetch(`${base}${entry.urlPath}`, { redirect: "manual", ...init });
    return verifyLiveProductionPage({
      entry,
      boot: { publicPath: site.manifest.adBootPath, sriSha384: site.manifest.adBootSriSha384 },
      status: res.status,
      headers: res.headers,
      html: edit(await res.text()),
      publisherId: PUBLISHER_ID,
      expectRdp: new Headers(init.headers).get("Sec-GPC") === "1",
    });
  };
  const entryFor = (urlPath: string): BuildManifestPageEntry => site.manifest.pages.find((p) => p.urlPath === urlPath)!;

  it("passes live T-53 on every page, with ads on exactly the two signed ones", async () => {
    const withAds: string[] = [];
    for (const entry of site.manifest.pages) {
      const result = await check(entry, {
        headers: {
          "If-None-Match": '"probe"',
          "If-Modified-Since": "Wed, 21 Oct 2099 07:28:00 GMT",
          "Sec-GPC": "1",
        },
      });
      assert.deepEqual([result.errors, result.warnings], [[], []], entry.urlPath);
      if (result.servedWithAds) withAds.push(entry.urlPath);
    }
    assert.deepEqual(withAds, [utility.urlPath, news.urlPath]);
  });

  it("catches any change on the wire, inside or outside the markers", async () => {
    const entry = entryFor(utility.urlPath);
    const edits: ReadonlyArray<[string, (html: string) => string]> = [
      ["page text", (h) => h.replace("</h1>", "!</h1>")],
      ["a paragraph inside a marker", (h) => h.replace("</aside><!--", "</aside><p>x</p><!--").replace("</aside><script", "</aside><p>x</p><script")],
      ["another publisher ID", (h) => h.replaceAll(PUBLISHER_ID, "ca-pub-9999999999999999")],
      ["a stale nonce", (h) => h.replace(/nonce="[^"]+"/, 'nonce="AAAAAAAAAAAAAAAAAAAAAA=="')],
      ["a Cloudflare beacon", (h) => h.replace("</body>", '<script data-cf-beacon="x"></script></body>')],
      ["an unresolved placeholder", (h) => h.replace(/data-ad-slot="\d+"/, 'data-ad-slot="__LB_EDGE_SLOT_X__"')],
      ["a missing marker end", (h) => h.replace("<!--ad:end-->", "")],
      ["no verification tag", (h) => h.replace(/<!--ad:begin slot=adsense_verify.*?<!--ad:end-->/, "")],
    ];
    for (const [name, edit] of edits) {
      const result = await check(entry, {}, (html) => {
        const changed = edit(html);
        assert.notEqual(changed, html, `${name}: nothing changed`);
        return changed;
      });
      assert.ok(result.errors.length > 0, name);
    }
    assert.deepEqual((await check(entry)).errors, []);
    const missingRdp = await check(entry, { headers: { "Sec-GPC": "1" } }, (h) => h.replace(' data-restrict-data-processing="1"', ""));
    assert.ok(missingRdp.errors.length > 0, "restricted data processing dropped");

    // C4: Last-Modified on a nonce-stamped monetized page must be rejected by live T-53 verification.
    const liveRes = await fetch(`${base}${utility.urlPath}`, { redirect: "manual" });
    const withLastMod = new Headers(liveRes.headers);
    withLastMod.set("Last-Modified", "Wed, 21 Oct 2026 07:28:00 GMT");
    const lastModResult = verifyLiveProductionPage({
      entry,
      boot: { publicPath: site.manifest.adBootPath, sriSha384: site.manifest.adBootSriSha384 },
      status: liveRes.status,
      headers: withLastMod,
      html: await liveRes.text(),
      publisherId: PUBLISHER_ID,
      expectRdp: false,
    });
    assert.ok(lastModResult.errors.some((e) => e.includes("Last-Modified")), "Last-Modified must fail live T-53");
  });

  it("serves non-US readers without ads, which the check reports as a warning only", async () => {
    const init = { headers: { "x-test-country": "DE" } };
    const result = await check(entryFor(utility.urlPath), init);
    assert.deepEqual(result.errors, []);
    assert.equal(result.servedWithAds, false);
    assert.equal(result.warnings.length, 1);
    const etag = (await fetch(`${base}${utility.urlPath}`, init)).headers.get("etag")!;
    const again = await fetch(`${base}${utility.urlPath}`, { headers: { ...init.headers, "If-None-Match": etag } });
    assert.equal(again.status, 304);
  });

  it("carries the opt-out cookie from the form to the next page", async () => {
    const optOut = await fetch(`${base}/privacy/rdp`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "rdp=1",
      redirect: "manual",
    });
    assert.equal(optOut.status, 303);
    const cookie = optOut.headers.get("set-cookie")!.split(";")[0]!;
    const html = await (await fetch(`${base}${utility.urlPath}`, { headers: { Cookie: cookie } })).text();
    assert.equal(html.split('data-restrict-data-processing="1"').length, 3);
  });

  it("serves the calculator frame the manifest lists and rejects unknown or traversal slugs", async () => {
    const framePath = `/tools/calc/${utility.calculator!.slug}/frame.html`;
    const res = await fetch(`${base}${framePath}`);
    assert.equal(res.status, 200);
    assert.deepEqual(verifyLiveCalculatorHeaders(framePath, "https://latestbreaking.com", res.headers), []);
    for (const bad of ["/tools/calc/nonexistent-calc/frame.html", "/tools/calc/BAD_SLUG/frame.html", "/tools/calc/a/b/frame.html"]) {
      assert.equal((await fetch(`${base}${bad}`)).status, 404, bad);
    }
  });

  it("issues fresh nonces per US request, enforces strict CSP drift checks, and honors weak ETags for non-US", async () => {
    const first = await fetch(`${base}${utility.urlPath}`, {
      headers: { "If-None-Match": '"stale"', "If-Modified-Since": "Wed, 21 Oct 2099 07:28:00 GMT" },
    });
    const second = await fetch(`${base}${utility.urlPath}`, {
      headers: { "If-None-Match": '"stale"', "If-Modified-Since": "Wed, 21 Oct 2099 07:28:00 GMT" },
    });
    assert.deepEqual([first.status, second.status], [200, 200]);
    const nonceOf = (res: Response) => /'nonce-([^']+)'/.exec(res.headers.get("content-security-policy") ?? "")?.[1];
    assert.notEqual(nonceOf(first), nonceOf(second), "consecutive US requests must get distinct nonces");

    // Verify verifyLiveProductionPage rejects weakened monetized and ad-free CSPs.
    const usHtml = await first.text();
    const weakUsHeaders = new Headers(first.headers);
    weakUsHeaders.set("Content-Security-Policy", `script-src 'nonce-${nonceOf(first)}'`);
    const weakUs = verifyLiveProductionPage({
      entry: entryFor(utility.urlPath),
      boot: { publicPath: site.manifest.adBootPath, sriSha384: site.manifest.adBootSriSha384 },
      status: 200,
      headers: weakUsHeaders,
      html: usHtml,
      publisherId: PUBLISHER_ID,
      expectRdp: false,
    });
    assert.ok(weakUs.errors.some((e) => e.includes("strict AdSense policy")));

    const deRes = await fetch(`${base}${utility.urlPath}`, { headers: { "x-test-country": "DE" } });
    const deHtml = await deRes.text();
    const weakDeHeaders = new Headers(deRes.headers);
    weakDeHeaders.set("Content-Security-Policy", "script-src 'none'");
    const weakDe = verifyLiveProductionPage({
      entry: entryFor(utility.urlPath),
      boot: { publicPath: site.manifest.adBootPath, sriSha384: site.manifest.adBootSriSha384 },
      status: 200,
      headers: weakDeHeaders,
      html: deHtml,
      publisherId: PUBLISHER_ID,
      expectRdp: false,
    });
    assert.ok(weakDe.errors.some((e) => e.includes("object-src 'none'")));

    const etag = deRes.headers.get("etag")!;
    const weak304 = await fetch(`${base}${utility.urlPath}`, { headers: { "x-test-country": "DE", "If-None-Match": `W/${etag}` } });
    assert.equal(weak304.status, 304);
  });

  it("emits zero-PII lb_pv Logpush records over HTTP that aggregate cleanly into Step 0 daily counts", async () => {
    const { aggregateLogpushNdjson } = await import("../../packages/step0-telemetry/src/logpushAggregator.ts");
    edge.logs.length = 0;
    const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36";
    await fetch(`${base}${utility.urlPath}?email=pii@example.com`, {
      headers: { "User-Agent": ua, Cookie: "session=topsecret", "CF-Connecting-IP": "198.51.100.42" },
    });
    await fetch(`${base}${news.urlPath}`, { headers: { "User-Agent": ua } });
    await fetch(`${base}${utility.urlPath}`, { method: "HEAD", headers: { "User-Agent": ua } });
    await fetch(`${base}${utility.urlPath}`, { headers: { "User-Agent": ua, "x-test-country": "DE" } });
    await fetch(`${base}${utility.urlPath}`, { headers: { "User-Agent": ua, "Sec-Purpose": "navigate", Purpose: "prefetch" } });

    const raw = edge.logs.join("\n");
    for (const pii of ["pii@example.com", "topsecret", "198.51.100.42", "Chrome/131"]) {
      assert.ok(!raw.includes(pii), `PII leaked into lb_pv log: ${pii}`);
    }
    const ndjson = edge.logs
      .map((line, i) => JSON.stringify({ EventTimestampMs: i, Logs: [{ Level: "log", Message: [line], TimestampMs: i }], Outcome: "ok", ScriptName: "latestbreaking-edge" }))
      .join("\n");
    const agg = aggregateLogpushNdjson([ndjson]);
    assert.equal(agg.rejectedLines, 0);
    assert.equal(agg.days.length, 1);
    assert.equal(agg.days[0]!.utility.usPvs, 1);
    assert.equal(agg.days[0]!.news.usPvs, 1);
    assert.equal(agg.days[0]!.excludedEvents, 3);
  });

  it("obeys slug kill-switch, global kill-switch, and signed takedown", async () => {
    edge.killSheets.add(nextKillSheet(KILL_NOTHING, { mode: "slug", path: utility.urlPath }, "drill"));
    const killed = await check(entryFor(utility.urlPath));
    assert.deepEqual([killed.errors, killed.servedWithAds], [[], false]);
    assert.equal((await check(entryFor(news.urlPath))).servedWithAds, true, "the other page keeps its ads");
    edge.killSheets.add(nextKillSheet(KILL_NOTHING, { mode: "global" }, "global drill"));
    const globalNews = await check(entryFor(news.urlPath));
    assert.deepEqual([globalNews.errors, globalNews.servedWithAds], [[], false]);
    const { payload } = nextTombstones(TOMBSTONES.baseline, { path: news.urlPath, reason: "drill", sequence: 1, nowUtc: utcMinutesFromNow(0) });
    edge.tombstones.add(payload);
    assert.equal((await fetch(`${base}${news.urlPath}`)).status, 410);
  });
});
