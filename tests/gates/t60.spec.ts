import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { handleWorkerFetch, urlPathToR2HtmlKey } from "../../edge/worker/src/index.ts";
import { buildNeutralPages, compilePage, WAVE1_UTILITY_PAGES } from "../../packages/compiler/src/index.ts";
import { runAdBoot } from "../helpers/adBootSandbox.ts";
import { createEdge, edgeRequest, manifestPayload } from "../helpers/edgeHarness.ts";
import { compileAndSignPage, createEphemeralSigningContext, TEST_AD_BOOT } from "../helpers/signingFixture.ts";

const RDP = 'data-restrict-data-processing="1"';
const ctx = createEphemeralSigningContext();
const { page, compiled } = compileAndSignPage(ctx, WAVE1_UTILITY_PAGES[0]!);

describe("Gate T-60 — Global Privacy Control and the lb_rdp opt-out (D-05 / D47 / SPEC_AMENDMENT A7)", () => {
  it("stamps restricted data processing on every unit before the first byte", async () => {
    const edge = createEdge(ctx);
    edge.html.objects.set(urlPathToR2HtmlKey(page.urlPath), compiled.html);
    edge.manifests.add(
      manifestPayload(TEST_AD_BOOT, {
        [page.urlPath]: {
          plane: "utility_reference",
          cohort: "utility",
          compositeHashSha256: compiled.compositeHashSha256,
          htmlSha256: compiled.htmlSha256,
          monetization: "signed_ads",
        },
      }),
      60,
    );
    const stamps = async (headers: Record<string, string>): Promise<number> => {
      const html = await (await handleWorkerFetch(edgeRequest(page.urlPath, { headers }), edge.env)).text();
      assert.equal(html.split("<ins ").length, 3, "the page carries both units");
      return html.split(RDP).length - 1;
    };
    assert.equal(await stamps({}), 0);
    assert.equal(await stamps({ "Sec-GPC": "1" }), 2);
    assert.equal(await stamps({ "Sec-GPC": "0" }), 0);
    assert.equal(await stamps({ Cookie: "a=b; lb_rdp=1" }), 2);
    assert.equal(await stamps({ Cookie: 'a=b; lb_rdp="1"' }), 2);
    assert.equal(await stamps({ Cookie: "lb_rdp=0; lb_rdp=1" }), 2);
    assert.equal(await stamps({ Cookie: "xlb_rdp=1" }), 0);
    assert.equal(await stamps({ Cookie: "foo_lb_rdp=1; lb_rdp=10" }), 0);
    assert.equal(await stamps({ Cookie: 'lb_rdp="10"' }), 0);
    assert.equal(await stamps({ Cookie: 'lb_rdp=1"' }), 0);

    // C3: US launch loads zero CMP; non-US strips 100% of ad nodes while keeping passive google-adsense-account.
    const usHtml = await (await handleWorkerFetch(edgeRequest(page.urlPath), edge.env)).text();
    assert.ok(!/__tcfapi|fundingchoicesmessages|tcf\s*v?2\.4/i.test(usHtml), "US launch must load zero CMP");
    const nonUsHtml = await (await handleWorkerFetch(edgeRequest(page.urlPath, { country: "DE" }), edge.env)).text();
    assert.ok(nonUsHtml.includes('<meta name="google-adsense-account" content="ca-pub-'), "non-US keeps verification meta");
    assert.ok(!/<ins\b|adsbygoogle|ad-boot\.|__tcfapi/i.test(nonUsHtml), "non-US strips all ad scripts and <ins> nodes");
  });

  it("repeats the check in the browser before the first push", () => {
    const restricted = (options: { readonly globalPrivacyControl?: boolean; readonly cookie?: string }): boolean[] => {
      const run = runAdBoot({ width: 1280, height: 900, ...options });
      run.fire("scroll");
      assert.equal(run.pushes(), 2);
      return run.units.map((u) => u.attributes.get("data-restrict-data-processing") === "1");
    };
    assert.deepEqual(restricted({}), [false, false]);
    assert.deepEqual(restricted({ globalPrivacyControl: true }), [true, true]);
    assert.deepEqual(restricted({ cookie: "a=b; lb_rdp=1" }), [true, true]);
    assert.deepEqual(restricted({ cookie: "xlb_rdp=1" }), [false, false]);
  });

  it("offers the opt-out form on /privacy without JavaScript", () => {
    const privacy = buildNeutralPages().find((p) => p.urlPath === "/privacy")!;
    const { html } = compilePage({ page: privacy, sameOriginAssets: [], nowUtc: ctx.nowUtc });
    assert.match(html, /<form method="POST" action="\/privacy\/rdp"/);
    assert.match(html, /<button type="submit" name="rdp" value="1"/);
    assert.match(html, /Sec-GPC: 1/);
  });

  it("lets anyone opt out, but only a same-origin form opt back in", async () => {
    const { env } = createEdge(ctx);
    const post = (body: string, headers: Record<string, string> = {}) =>
      handleWorkerFetch(
        edgeRequest("/privacy/rdp", { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers } }),
        env,
      );
    const optOut = await post("rdp=1", { "Sec-Fetch-Site": "cross-site" });
    assert.equal(optOut.status, 303);
    assert.equal(optOut.headers.get("Location"), "/privacy");
    // Readable by ad-boot, which has to see it (no HttpOnly).
    assert.equal(optOut.headers.get("Set-Cookie"), "lb_rdp=1; Path=/; Secure; SameSite=Lax; Max-Age=31536000");

    for (const headers of [{ "Sec-Fetch-Site": "cross-site" }, { "Sec-Fetch-Site": "same-site" }, { Origin: "https://evil.example" }, {}]) {
      const res = await post("rdp=0", headers);
      assert.equal(res.status, 403, JSON.stringify(headers));
      assert.equal(res.headers.get("Set-Cookie"), null);
    }
    for (const headers of [{ "Sec-Fetch-Site": "same-origin" }, { Origin: "https://latestbreaking.com" }]) {
      const res = await post("rdp=0", headers);
      assert.equal(res.status, 303);
      assert.match(res.headers.get("Set-Cookie") ?? "", /^lb_rdp=; .*Max-Age=0$/);
    }
    assert.equal((await post("x".repeat(2000))).status, 413);
    assert.equal((await handleWorkerFetch(edgeRequest("/privacy/rdp"), env)).status, 405);
  });
});
