/** T-51: at most twelve unfinished drafts. At the cap the desk stops accepting, and scheduled releases go on. */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { DAILY_CAP, PENDING_CAP, readTables, WEEKLY_CAP } from "../../packages/newsroom/src/decide.ts";
import { decideAll, openWork } from "../../packages/newsroom/src/desk.ts";
import { createJson, type Observation } from "../../packages/newsroom/src/ledger.ts";
import { advance } from "../../packages/newsroom/src/ledger.ts";
import type { SensedSource } from "../../packages/newsroom/src/sense.ts";
import { createMemoryStore } from "../helpers/memoryStore.ts";

const NOW = "2026-12-24T15:00:00Z";
const tables = readTables(fs.readFileSync("newsroom/topics.json", "utf8"), fs.readFileSync("newsroom/impact.json", "utf8"));
const rule = (n: number, claimedUtc = NOW): Observation => ({
  id: `r${n}`,
  sourceId: "federal-register",
  externalId: `2026-${10_000 + n}`,
  title: `Income tax credit for savers, part ${n}`,
  url: `https://www.federalregister.gov/documents/2026/12/24/2026-${10_000 + n}/income-tax-credit`,
  firstSeenUtc: claimedUtc,
  claimedUtc,
  documentType: "Rule",
  effectiveOn: "2027-02-01",
  snapshotKey: "x",
});
const sensed = (...observations: Observation[]): readonly SensedSource[] => [{ sourceId: observations[0]!.sourceId, problem: null, slots: [], observations }];
const run = (store: ReturnType<typeof createMemoryStore>, items: readonly SensedSource[], nowUtc = NOW) => decideAll(store, items, { nowUtc, tables, briefSlugs: new Set() });

/** Twelve accepted events from weeks ago that nobody has finished, so only the queue cap is in the way. */
async function withPending(count: number) {
  const store = createMemoryStore();
  for (let n = 0; n < count; n++) {
    const observation = rule(900 + n, "2026-12-01T00:00:00Z");
    const key = `fr:${observation.externalId}`;
    await advance(store, key, "OBSERVED", { atUtc: "2026-12-01T00:00:00Z", reason: "" });
    await advance(store, key, "DECIDED", { atUtc: "2026-12-01T00:00:00Z", reason: "new", detail: { observation, decision: { kind: "new", lane: "B", topic: "income-tax", textUrl: observation.url, calculators: [] } } });
  }
  return store;
}

describe("Gate T-51 (twelve pending drafts at most)", () => {
  it("has the cap that FINAL_PLAN R3.8 sets", () => {
    assert.deepEqual([PENDING_CAP, DAILY_CAP, WEEKLY_CAP], [12, 1, 3]);
  });

  it("accepts the twelfth draft and holds the thirteenth", async () => {
    for (const [pending, kind] of [[11, "new"], [12, "hold"]] as const) {
      const store = await withPending(pending);
      const { decided } = await run(store, sensed(rule(1)));
      assert.equal(decided[0]!.decision.kind, kind, `${pending} waiting`);
      assert.equal((await openWork(store)).b.length, 12);
    }
  });

  it("never fills up from one run that finds many rules at once", async () => {
    const store = createMemoryStore();
    const { decided } = await run(store, sensed(...Array.from({ length: 40 }, (_, n) => rule(n))));
    assert.equal(decided.length, 40, "each has a decision");
    assert.equal(decided.filter((d) => d.decision.kind === "new").length, DAILY_CAP);
    const nextDay = await run(store, sensed(...Array.from({ length: 5 }, (_, n) => rule(100 + n, "2026-12-25T15:00:00Z"))), "2026-12-25T16:00:00Z");
    assert.equal(nextDay.decided.filter((d) => d.decision.kind === "new").length, DAILY_CAP);
  });

  it("does not count scheduled releases, and never holds one", async () => {
    const store = await withPending(12);
    const cpi: Observation = { ...rule(1), sourceId: "bls-cpi", title: "CPI for all items decreases 0.1% in November", url: "https://www.bls.gov/news.release/archives/cpi_12102026.htm", claimedUtc: NOW };
    const { decided } = await run(store, sensed(cpi));
    assert.deepEqual(decided.map((d) => [d.key, d.decision.kind]), [["bls:cpi:2026-11", "new"]]);
    assert.equal((await openWork(store)).a.length, 1);
  });

  it("frees a place when a draft ends", async () => {
    const store = await withPending(12);
    const key = "fr:2026-10900";
    await advance(store, key, "HELD", { atUtc: NOW, reason: "rules" });
    await advance(store, key, "DROPPED", { atUtc: NOW, reason: "expired" });
    await createJson(store, `closed/${"fr~3a2026-10900"}.json`, {});
    assert.equal((await run(store, sensed(rule(1)))).decided[0]!.decision.kind, "new");
  });

  it("enforces the daily and weekly caps across separate runs via persisted accepted/ keys", async () => {
    const store = createMemoryStore();
    const first = await run(store, sensed(rule(201, "2026-12-20T12:00:00Z")), "2026-12-20T12:30:00Z");
    assert.equal(first.decided[0]!.decision.kind, "new");
    // Same day, 1 hour later in a fresh decideAll call: daily cap (1/24h) must hold it.
    const sameDay = await run(store, sensed(rule(202, "2026-12-20T13:00:00Z")), "2026-12-20T13:30:00Z");
    assert.deepEqual(sameDay.decided[0]!.decision, { kind: "hold", reason: "cap", pages: [] });
    // Two more days, each > 24h apart, reach the weekly cap of 3 within 168h.
    assert.equal((await run(store, sensed(rule(203, "2026-12-21T13:00:00Z")), "2026-12-21T13:30:00Z")).decided[0]!.decision.kind, "new");
    assert.equal((await run(store, sensed(rule(204, "2026-12-22T14:00:00Z")), "2026-12-22T14:30:00Z")).decided[0]!.decision.kind, "new");
    // Fourth within 168h (> 24h after third): weekly cap (3/168h) must hold it.
    const fourth = await run(store, sensed(rule(205, "2026-12-23T15:00:00Z")), "2026-12-23T15:30:00Z");
    assert.deepEqual(fourth.decided[0]!.decision, { kind: "hold", reason: "cap", pages: [] });
    // Corrupt accepted/ key fails closed toward the daily cap instead of being ignored.
    const corruptStore = createMemoryStore();
    await createJson(corruptStore, "accepted/not-a-timestamp.json", {});
    const blocked = await run(corruptStore, sensed(rule(206, NOW)), NOW);
    assert.deepEqual(blocked.decided[0]!.decision, { kind: "hold", reason: "cap", pages: [] });
  });
});
