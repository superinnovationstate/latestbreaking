import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  extractNumericTokens,
  lintArticleCraft,
  lintQuarantinedProse,
  measureOverlap,
  reviewIsSubstantive,
  verifyQuote,
  verifySentenceNumbers,
  type ClaimRecord,
  type DraftBundleRecord,
  type NumericAtom,
  type SentenceRecord,
} from "../../packages/contracts/src/proseLinter.ts";

const SHA = "a".repeat(64);
const pct = (v: string, period?: NumericAtom["period"]): NumericAtom => ({
  canonicalValue: v,
  unit: "%",
  currency: null,
  ...(period !== undefined ? { period } : {}),
});
const pp = (v: string): NumericAtom => ({ canonicalValue: v, unit: "pp", currency: null });

const makeClaim = (id: string, over: Partial<ClaimRecord>): ClaimRecord => ({
  claimId: id,
  snapshotSha256: SHA,
  sourceLocator: `/series/${id}`,
  extractedBy: "parser",
  admissibility: "OFFICIAL_ACT_OR_STATEMENT",
  zoc: "ZOC_A1",
  subjectTerms: ["inflation"],
  entityLabels: ["Bureau of Labor Statistics"],
  numbers: [],
  calcKind: "none",
  hedged: false,
  relativeOfClaimId: null,
  contradictedByClaimIds: [],
  ...over,
});

const sent = (
  text: string,
  claimIds: string[],
  field: SentenceRecord["field"] = "body",
  paragraph = 0,
): SentenceRecord => ({ field, paragraph, text, claimIds });

describe("Gate T-55 — Prose-Number Quarantine & Full Adversarial Probe Suite (adversarial.ts + extra.ts)", () => {
  it("quarantines digits, spelled numbers, magnitude verbs, metric negations, temporal superlatives, and raw URLs", () => {
    assert.ok(lintQuarantinedProse("Consumer prices reached 3.2% last month.").some((i) => i.code === "PROSE_RAW_DIGIT"));
    assert.ok(lintQuarantinedProse("Rates increased by half a percentage point.").some((i) => i.code === "PROSE_SPELLED_NUMBER"));
    assert.ok(lintQuarantinedProse("Borrowing costs doubled while output slumped.").some((i) => i.code === "PROSE_MAGNITUDE_VERB"));
    assert.ok(lintQuarantinedProse("Core inflation showed no change over the quarter.").some((i) => i.code === "PROSE_NEGATION_METRIC"));
    assert.ok(lintQuarantinedProse("The index posted its highest since the prior cycle.").some((i) => i.code === "PROSE_TEMPORAL_SUPERLATIVE"));
    assert.ok(lintQuarantinedProse("Read more at https://www.bls.gov/cpi/ today.").some((i) => i.code === "PROSE_RAW_URL"));
    assert.equal(lintQuarantinedProse("The agency published its scheduled monthly bulletin for households.").length, 0);
  });

  it("closes ALL numeric & directional probes from adversarial.ts (N1, N2, N3, N4, N5, N5b, N6, N7, N8, N19, N20, N24, N25, N30)", () => {
    const ctx: NumericAtom[] = [{ canonicalValue: "2026-12-04", unit: "date", currency: null }];
    const run = (text: string, cs: ClaimRecord[]) =>
      verifySentenceNumbers(sent(text, cs.map((c) => c.claimId)), new Map(cs.map((c) => [c.claimId, c])), ctx).map((i) => i.code);

    // N1: "Growth fell 0.5pp" vs +0.5 change -> MUST flag
    assert.ok(run("Growth fell 0.5 percentage points.", [makeClaim("c1", { subjectTerms: ["growth"], calcKind: "change", numbers: [pp("0.5")] })]).length > 0);
    // N2: swapped directions
    assert.ok(
      run("Exports fell 2% while imports rose 3%.", [
        makeClaim("c2a", { subjectTerms: ["exports"], calcKind: "change", numbers: [pct("2")] }),
        makeClaim("c2b", { subjectTerms: ["imports"], calcKind: "change", numbers: [pct("-3")] }),
      ]).length >= 2,
    );
    // N3: "slumped" for +0.3 change
    assert.ok(run("Payrolls slumped 0.3%.", [makeClaim("c3", { subjectTerms: ["payrolls"], calcKind: "change", numbers: [pct("0.3")] })]).length > 0);
    // N4: "grew 0.3%" vs GDP level -0.3 (calcKind none)
    assert.ok(run("The economy grew 0.3% in the quarter.", [makeClaim("c4", { subjectTerms: ["economy"], numbers: [pct("-0.3")] })]).length > 0);
    // N5: "half a percentage point" vs -0.25pp
    assert.ok(run("The central bank cut rates by half a percentage point.", [makeClaim("c5", { subjectTerms: ["rates"], calcKind: "change", numbers: [pp("-0.25")] })]).length > 0);
    // N5b: "one percentage point" vs +0.3pp
    assert.ok(run("Unemployment rose by one percentage point.", [makeClaim("c5b", { subjectTerms: ["unemployment"], calcKind: "change", numbers: [pp("0.3")] })]).length > 0);
    // N6: m/m 0.2% presented as y/y when untagged multi-atom
    assert.ok(run("Prices rose 0.2% from a year earlier.", [makeClaim("c6", { subjectTerms: ["prices"], numbers: [pct("0.2"), pct("2.7")] })]).length > 0);
    // N7: entityLabel masks wrong figure
    assert.ok(run("Spending rose 9.4% this year.", [makeClaim("c7", { subjectTerms: ["spending"], entityLabels: ["rose 9.4%"], extractedBy: "llm_extractor", numbers: [pct("4.0")] })]).length > 0);
    // N8: malformed atom (unit %, date string) does NOT throw, returns MALFORMED_CLAIM_ATOM
    assert.ok(run("Inflation was 5.2%.", [makeClaim("c8", { numbers: [pct("2026-12-04")] })]).includes("MALFORMED_CLAIM_ATOM"));
    // N19: legitimate "cut to 4.25%" with both change (-0.25pp) and level (4.25%) -> 0 errors!
    assert.equal(run("The Fed cut its rate to 4.25%.", [makeClaim("c19", { subjectTerms: ["rate"], calcKind: "change", numbers: [pp("-0.25"), pct("4.25")] })]).length, 0);
    // N20: direction verb on level-only claim -> MUST flag
    assert.ok(run("Inflation rose to 5.2%.", [makeClaim("c20", { numbers: [pct("5.2")] })]).length > 0);
    // N24: "4 December" omits year when claim atom is 2025 vs 2026 context
    assert.ok(run("Inflation was 5.2% on 4 December.", [makeClaim("c24", { numbers: [pct("5.2"), { canonicalValue: "2025-12-04", unit: "date", currency: null }] })]).length > 0);
    // N25: AUD figure written bare "$4bn"
    assert.ok(run("Spending was $4bn.", [makeClaim("c25", { subjectTerms: ["spending"], numbers: [{ canonicalValue: "4000000000", unit: "count", currency: "AUD" }] })]).includes("CURRENCY_SYMBOL_MISMATCH"));
    // N30: "0%" printed for 0.4%
    assert.ok(run("Inflation was 0%.", [makeClaim("c30", { numbers: [pct("0.4")] })]).length > 0);
  });

  it("closes ALL extra.ts probes (4.25%–4.50% range, 14:30 time atom, 'a third of', 'doubled', 'first rise')", () => {
    const c = makeClaim("fedrange", { numbers: [pct("4.25"), pct("4.50")] });
    const m = new Map([[c.claimId, c]]);
    assert.equal(verifySentenceNumbers(sent("The Fed set its rate range at 4.25%–4.50%.", [c.claimId]), m, []).length, 0);
    assert.equal(verifySentenceNumbers(sent("The Fed set its rate range at 4.25% to 4.50%.", [c.claimId]), m, []).length, 0);
    assert.ok(verifySentenceNumbers(sent("The statement was released at 14:30.", [c.claimId]), m, []).some((i) => i.code === "UNBOUND_TIME_TOKEN"));

    const ct = makeClaim("time1", { numbers: [{ canonicalValue: "14:30", unit: "time", currency: null }] });
    assert.equal(verifySentenceNumbers(sent("The rate decision came at 14:30.", [ct.claimId]), new Map([[ct.claimId, ct]]), []).length, 0);

    const toks = extractNumericTokens("Prices doubled and a third of firms saw the first rise.");
    assert.ok(toks.some((t) => t.kind === "magnitude" && t.raw.toLowerCase() === "doubled"));
    assert.ok(toks.some((t) => t.kind === "spelled_number"));
    assert.ok(toks.some((t) => t.kind === "temporal_superlative"));
  });

  it("closes ALL craft, quote, overlap, and reviewer probes (N9, N10, N10b, N11, N12, N13, N14, N15, N17, N17b, N21, N22, N26, N27)", () => {
    // N26: ellipsis drops words -> rejected; N14: wrong speaker span -> rejected
    const enc = new TextEncoder();
    const doc = 'Governor: "We see nothing that would justify raising rates."';
    const bytes = enc.encode(doc);
    const qs = doc.indexOf("We see");
    const qe = doc.indexOf('."') + 1;
    const bs = enc.encode(doc.slice(0, qs)).length;
    const be = enc.encode(doc.slice(0, qe)).length;
    const trustedSpan = [{ snapshotSha256: SHA, speakerId: "gov", byteStart: 0, byteEnd: bytes.byteLength }];

    assert.ok(verifyQuote({ quoteText: "We see [...] would justify raising rates.", speakerId: "gov", snapshotSha256: SHA, byteStart: bs, byteEnd: be }, bytes, trustedSpan).some((i) => i.code === "QUOTE_ELLIPSIS_FORBIDDEN"));
    assert.ok(verifyQuote({ quoteText: "We see nothing that would justify raising rates.", speakerId: "chancellor", snapshotSha256: SHA, byteStart: bs, byteEnd: be }, bytes, trustedSpan).some((i) => i.code === "QUOTE_SPEAKER_SPAN_UNVERIFIED"));

    // N17, N17b, N21, N22: Overlap detection without quote/entityLabel bypass
    const copied = "The central bank held its key rate at 4.25 per cent on Thursday, saying inflation remained too high.";
    const src = [{ text: `${copied} Other unrelated text follows here.`, publicDomain: false }];
    assert.ok(measureOverlap(`"${copied}" Analysts expect a cut.`, src).issues.length > 0);
    assert.ok(measureOverlap(`He said "yes. ${copied} She said "no".`, src).issues.length > 0);
    assert.ok(measureOverlap(`${copied} Analysts expect a cut.`, src, []).issues.length > 0); // N22 entityLabel never masks
    assert.equal(measureOverlap(`'${copied}' Analysts expect a cut.`, src, [copied]).issues.length, 0); // Verified quote stripped cleanly (N21)

    // Craft probes: N9, N10, N10b, N11, N12, N13, N27
    const cInfl = makeClaim("cinfl", { numbers: [pct("5.2")] });
    const cHedged = makeClaim("chedged", { subjectTerms: ["growth"], hedged: true, numbers: [pct("1.1")] });
    const makeBundle = (over: Partial<DraftBundleRecord>): DraftBundleRecord => ({
      deskCode: "public_statistics",
      kind: { type: "narrative" },
      leadClaimId: cInfl.claimId,
      protocolPrimaryClaimId: cInfl.claimId,
      claims: [cInfl, cHedged],
      sentences: [
        sent("US inflation at 5.2% in BLS data", [cInfl.claimId], "headline"),
        sent("BLS: inflation at 5.2%", [cInfl.claimId], "seoTitle"),
        sent("Inflation was 5.2% in November, the BLS said.", [cInfl.claimId], "body", 0),
      ],
      quotes: [],
      attributedSpans: [],
      riskFlags: [],
      heroAssetSha256: null,
      ...over,
    });

    assert.ok(lintArticleCraft(makeBundle({ sentences: [sent("Inflation was 5.2%.", [cInfl.claimId], "body")] }), cInfl.claimId).some((i) => i.code === "MISSING_HEADLINE")); // N9
    assert.ok(lintArticleCraft(makeBundle({ sentences: [sent("Shocking jump in inflation", [cInfl.claimId], "headline"), sent("SEO", [cInfl.claimId], "seoTitle")] }), cInfl.claimId).some((i) => i.code === "CLICKBAIT_LANGUAGE")); // N10
    assert.equal(lintArticleCraft(makeBundle({ sentences: [sent("NASDAQ and BLS report 5.2% inflation", [cInfl.claimId], "headline"), sent("BLS inflation 5.2%", [cInfl.claimId], "seoTitle")] }), cInfl.claimId).length, 0); // N10b
    assert.ok(lintArticleCraft(makeBundle({ sentences: [sent("Headline", [cInfl.claimId], "headline"), sent("SEO", [cInfl.claimId], "seoTitle"), sent("Growth was 1.1% in May.", [cHedged.claimId], "body")] }), cInfl.claimId).some((i) => i.code === "MISSING_HEDGE_QUALIFIER")); // N11
    assert.ok(lintArticleCraft(makeBundle({ sentences: [sent("Headline", [cInfl.claimId], "headline"), sent("SEO", [cInfl.claimId], "seoTitle"), sent('The governor said "we will cut rates next month".', [], "body")] }), cInfl.claimId).some((i) => i.code === "UNBOUND_INLINE_QUOTE")); // N12
    assert.ok(lintArticleCraft(makeBundle({ leadClaimId: cHedged.claimId, protocolPrimaryClaimId: null }), cInfl.claimId).some((i) => i.code === "LEAD_CLAIM_MISMATCH")); // N13
    assert.ok(lintArticleCraft(makeBundle({ sentences: [sent("Headline", [cInfl.claimId], "headline"), sent("SEO", [cInfl.claimId], "seoTitle"), sent("Inflation was 5.2% amid higher energy costs.", [cInfl.claimId], "body")] }), cInfl.claimId).some((i) => i.code === "UNVERIFIED_CAUSAL_LINK")); // N27

    // N15: reviewer flags everything -> rejected
    assert.equal(
      reviewIsSubstantive(
        { requiredClaimIds: ["x"], openedClaimIds: ["x"], plantedProbeIds: ["p1"], flaggedProbeIds: ["p1", "a", "b", "c"], activeSeconds: 121, reviewedRevisionHash: "h" },
        120,
      ),
      false,
    );
  });

  it("closes Stage 1 adversarial bypasses (sign flips, locale decimal commas, malformed dates, curly quotes)", () => {
    const run = (text: string, cs: ClaimRecord[]) =>
      verifySentenceNumbers(sent(text, cs.map((c) => c.claimId)), new Map(cs.map((c) => [c.claimId, c])), []).map((i) => i.code);

    // Sign-flip bypasses: positive prose vs negative atom without downward verb; negative prose vs positive atom; Unicode minus
    assert.ok(run("Inflation was 2.5%.", [makeClaim("sf1", { numbers: [pct("-2.5")] })]).includes("SIGN_MISMATCH"));
    assert.ok(run("Inflation was -2.5%.", [makeClaim("sf2", { numbers: [pct("2.5")] })]).includes("SIGN_MISMATCH"));
    assert.ok(run("Inflation was \u22122.5%.", [makeClaim("sf3", { numbers: [pct("2.5")] })]).includes("SIGN_MISMATCH"));
    assert.equal(run("GDP fell 0.5% in the quarter.", [makeClaim("sf4", { subjectTerms: ["gdp"], calcKind: "change", numbers: [pct("-0.5")] })]).length, 0);
    // ASCII hyphen range must still extract two positive figures cleanly
    assert.equal(run("The Fed set its rate range at 4.25%-4.50%.", [makeClaim("sf5", { numbers: [pct("4.25"), pct("4.50")] })]).length, 0);

    // Locale decimal comma bypass: "5,2%" must NOT split into 5 and 2%
    assert.ok(
      run("Inflation was 5,2%.", [
        makeClaim("ld1", {
          numbers: [
            { canonicalValue: "5", unit: "count", currency: null },
            pct("2"),
          ],
        }),
      ]).includes("LOCALE_DECIMAL_COMMA"),
    );

    // Malformed calendar dates in prose & claim atoms
    assert.ok(run("Inflation was 5.2% on February 30, 2026.", [makeClaim("md1", { numbers: [pct("5.2")] })]).includes("MALFORMED_DATE"));
    assert.ok(run("Inflation was 5.2% on 29 February 2025.", [makeClaim("md2", { numbers: [pct("5.2")] })]).includes("MALFORMED_DATE"));
    assert.ok(run("Inflation was 5.2% on 2026-02-30.", [makeClaim("md3", { numbers: [pct("5.2")] })]).includes("MALFORMED_DATE"));
    assert.ok(run("Inflation was 5.2%.", [makeClaim("md4", { numbers: [pct("5.2"), { canonicalValue: "2026-02-30", unit: "date", currency: null }] })]).includes("MALFORMED_CLAIM_ATOM"));

    // Curly/smart quotes & guillemets cannot evade N12 unbound inline quote check
    const cInfl = makeClaim("cq1", { numbers: [pct("5.2")] });
    const curlyBundle: DraftBundleRecord = {
      deskCode: "public_statistics",
      kind: { type: "narrative" },
      leadClaimId: cInfl.claimId,
      protocolPrimaryClaimId: cInfl.claimId,
      claims: [cInfl],
      sentences: [
        sent("BLS reports 5.2% inflation", [cInfl.claimId], "headline"),
        sent("BLS inflation 5.2%", [cInfl.claimId], "seoTitle"),
        sent("The governor said \u201Cwe will cut rates next month\u201D.", [], "body"),
      ],
      quotes: [],
      attributedSpans: [],
      riskFlags: [],
      heroAssetSha256: null,
    };
    assert.ok(lintArticleCraft(curlyBundle, cInfl.claimId).some((i) => i.code === "UNBOUND_INLINE_QUOTE"));
  });
});
