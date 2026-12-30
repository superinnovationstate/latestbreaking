import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ALL_UTILITY_PAGES,
  compilePage,
  getAllStep0Pages,
  missingSigningPrerequisites,
  parseOwnerRootPin,
  STEP0_NEWS_PAGES,
} from "../../packages/compiler/src/index.ts";
import { OFFICIAL_AGENCY_ALLOWED_HOSTNAMES, parseUtcTimestamp, validateSourceRef, type PageSourceDocument } from "../../packages/contracts/src/index.ts";
import { FIXTURE_NEWS_PAGES } from "../helpers/briefFixtures.ts";
import { compileAndSignPage, createEphemeralSigningContext, signablePage } from "../helpers/signingFixture.ts";

const NOW = parseUtcTimestamp("2026-12-21T10:00:00Z");
const page = ALL_UTILITY_PAGES[0]!;
const compile = (p: PageSourceDocument): string => compilePage({ page: p, sameOriginAssets: [], nowUtc: NOW }).html;

describe("Gate T-25 — no impersonation, primary sources, disclaimer, named reviewers (31 U.S.C. §333 / R3.12 / R3.13)", () => {
  it("rejects Regional Fed, FRED, non-default ports and news sources", () => {
    for (const [agency, url] of [
      ["Federal Reserve Board", "https://fred.stlouisfed.org/series/CPIAUCSL"],
      ["Federal Reserve Board", "https://www.newyorkfed.org/markets/reference-rates/sofr"],
      ["BLS", "https://www.reuters.com/markets/us/cpi-report"],
      ["IRS", "https://www.nerdwallet.com/article/taxes/federal-income-tax-brackets"],
      ["IRS", "https://www.irs.gov.evil.example/x"],
      ["IRS", "https://www.irs.gov:8443/pub/irs-pdf/p15t.pdf"],
    ] as const) {
      const ref = { agency, authority: "17 U.S.C. § 105", documentTitle: "Test", url, accessedUtc: NOW };
      assert.equal(validateSourceRef(ref).ok, false, url);
      assert.throws(() => compile({ ...page, sources: [ref] }), /Invalid SourceRef/, url);
    }
  });

  it("lets a page cite, link or quote nothing but government hosts", () => {
    const hosts = Object.values(OFFICIAL_AGENCY_ALLOWED_HOSTNAMES).flat();
    assert.ok(hosts.length > 40);
    assert.deepEqual(hosts.filter((h) => !/^[a-z0-9.-]+\.(?:gov|mil)$/.test(h)), [], "Reserve Banks and publishers have neither ending");
    const quoting = (sourceUrl: string) => () => compile({ ...page, blocks: [{ kind: "quote", speaker: "A", role: "B", text: "C", sourceUrl }] });
    assert.doesNotThrow(quoting("https://www.federalreserve.gov/newsevents/speech.htm"));
    for (const url of ["https://www.reuters.com/x", "https://fred.stlouisfed.org/x", "https://www.bls.gov.evil.example/", "https://evil.gov/", "http://www.bls.gov/x", "https://a:b@www.bls.gov/x", "https://www.bls.gov:8443/x", "javascript:alert(1)", "/about", ""]) {
      assert.throws(quoting(url), /Owner Law 2/, url);
    }
  });

  it("blocks titles that pose as the government or make an agency the owner of a tool", () => {
    for (const title of [
      "An Official Website of the United States Government: Tax Brackets",
      "Official U.S. Government IRS Portal",
      "Official SSA Calculator",
      "IRS Tax Bracket Calculator",
      "SSA Benefits Estimator",
    ]) {
      assert.throws(() => compile({ ...page, title }), /T-25 violation/, title);
    }
    assert.doesNotThrow(() => compile({ ...page, title: "2026 Medicare Part B Premiums and Brackets" }));
  });

  it("puts the full disclaimer above the lead on every utility and news page", () => {
    for (const p of [...ALL_UTILITY_PAGES, ...STEP0_NEWS_PAGES]) {
      const html = compile(p);
      const at = html.indexOf('<div class="lb-disc" role="note">');
      assert.ok(at > 0 && at < html.indexOf('<p class="lb-lead">'), p.urlPath);
      for (const phrase of ["not legal, tax, or financial advice", "attorney or tax professional", "not affiliated with, endorsed by, or operated by any U.S. government agency"]) {
        assert.ok(html.includes(phrase), `${p.urlPath} lacks: ${phrase}`);
      }
    }
  });

  it("never claims a review that has not happened", () => {
    for (const p of getAllStep0Pages()) {
      if (p.attribution.kind !== "pending") continue;
      const html = compile(p);
      assert.match(html, /Not reviewed by a person/, p.urlPath);
      assert.match(html, /No person has reviewed this page/, p.urlPath);
      assert.ok(!/reviewed and approved by/.test(html), p.urlPath);
    }
    const signed = compile(signablePage(page));
    assert.match(signed, /Drafted with AI assistance from official records; reviewed and approved by Test Reviewer\./);
    assert.match(signed, /Written by Test Author/);
  });

  it("refuses a page whose author is also its reviewer", () => {
    const { attribution, ...signable } = signablePage(page);
    assert.ok(attribution.kind === "named");
    assert.throws(
      () => compile({ ...signable, attribution: { ...attribution, reviewerId: attribution.authorId } }),
      /author and reviewer must be different people/,
    );
    assert.throws(
      () => compile({ ...signable, attribution: { ...attribution, reviewerId: ` ${attribution.authorId.toUpperCase()} ` } }),
      /author and reviewer must be different people/,
    );
    assert.throws(
      () => compile({ ...signable, attribution: { ...attribution, reviewerName: attribution.authorName.toLowerCase() } }),
      /author and reviewer must be different people/,
    );
  });

  it("names what a page still lacks, and gives no ads to a signed page that lacks it", () => {
    const signable = signablePage(page);
    assert.deepEqual(missingSigningPrerequisites(signable), []);
    const lacking: ReadonlyArray<[PageSourceDocument, RegExp]> = [
      [{ ...signable, blocks: page.blocks.slice(0, 5) }, /600 words/],
      [{ ...signable, attribution: { kind: "pending" } }, /named author and a different named reviewer/],
      [{ ...signable, workedExamples: signable.workedExamples!.slice(0, 2) }, /3 worked examples/],
      [{ ...signable, yearOverYear: { kind: "pending" } }, /change from last year/],
      [{ ...signable, sources: [] }, /official source/],
      [{ ...signablePage(FIXTURE_NEWS_PAGES[0]!), release: { kind: "pending" } }, /facts of the release/],
    ];
    for (const [p, expected] of lacking) assert.match(missingSigningPrerequisites(p).join("; "), expected);

    // A valid signature over an incomplete page still yields no ads.
    const ctx = createEphemeralSigningContext();
    const thin = compileAndSignPage(ctx, { ...page, workedExamples: [] }).compiled;
    assert.equal(thin.verification.status === "rejected" && thin.verification.reason, "added_value_incomplete");
    assert.equal(thin.adSlotsEmitted, 0);
  });

  it("parses the owner root pin strictly", () => {
    assert.throws(() => parseOwnerRootPin({ purpose: "other", minimum_registry_sequence: 0, owner_root: null }), /purpose/);
    assert.throws(() => parseOwnerRootPin({ purpose: "latestbreaking/r3.10/owner-root", owner_root: null }), /minimum_registry_sequence/);
  });
});
