/** Owner Law 4: the cadence and the mode of the newsroom change without a deploy, and every part of it obeys. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, it } from "node:test";
import clock, { workflowsFor, type ClockBucket } from "../../edge/clock/src/index.ts";
import { CLOCK } from "../../edge/worker/deployment.ts";
import { easternToUtc, slotOf } from "../../packages/newsroom/src/clock.ts";
import { CADENCES, cadenceOf, changeControl, inForce, MODES, modeWord, readControl, TICK_MINUTES, type Cadence, type InForce } from "../../packages/newsroom/src/control.ts";
import { readTables } from "../../packages/newsroom/src/decide.ts";
import { awaitingRelease, decideAll, openWork, settle, stalledBriefs, type Outcome } from "../../packages/newsroom/src/desk.ts";
import { eventSteps, type Observation } from "../../packages/newsroom/src/ledger.ts";
import { cleanStreak, recordShadow } from "../../packages/newsroom/src/promotion.ts";
import { buildStatus, statusReport } from "../../packages/newsroom/src/status.ts";
import { createOnlyStore } from "../../scripts/lib/r2.ts";
import { composeRelease } from "../../scripts/newsroom-parse.ts";
import { claimNow } from "../../scripts/newsroom.ts";
import { archivedReleases } from "../helpers/briefFixtures.ts";
import { createFakeR2 } from "../helpers/fakeR2.ts";
import { createMemoryStore, type MemoryStore } from "../helpers/memoryStore.ts";

const NOW = "2026-12-10T14:00:00Z";
const MADE = { by: "owner", atUtc: NOW };
const MINUTE = 60_000;
const encode = (value: unknown): Uint8Array => new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));

/** The same objects through the clock's R2 binding, a few names at a time. */
const bindingOf = (store: MemoryStore, page = 2): ClockBucket => ({
  get: async (key) => {
    const bytes = store.objects.get(key);
    return bytes === undefined ? null : { arrayBuffer: async () => new Uint8Array(bytes).buffer };
  },
  list: async ({ prefix, cursor }) => {
    const keys = await store.list(prefix);
    const from = Number(cursor ?? 0);
    const truncated = from + page < keys.length;
    return { objects: keys.slice(from, from + page).map((key) => ({ key })), truncated, ...(truncated ? { cursor: String(from + page) } : {}) };
  },
});

describe("the owner's switches", () => {
  it("run every ten minutes until the first change, under NEWSROOM_MODE alone", async () => {
    assert.equal(await readControl(createMemoryStore()), null);
    assert.deepEqual(MODES.map((limit) => inForce(limit, null)), MODES.map((mode) => ({ mode, cadence: 10 })));
  });

  it("obey the stricter of the variable and the switch, and a pause is off", () => {
    const table = MODES.map((limit) => MODES.map((mode) => inForce(limit, { cadence: 25, mode }).mode));
    assert.deepEqual(table, [
      ["off", "off", "off"],
      ["off", "shadow", "shadow"],
      ["off", "shadow", "live"],
    ]);
    for (const limit of MODES) assert.deepEqual(inForce(limit, { cadence: "paused", mode: "live" }), { mode: "off", cadence: "paused" });
  });

  it("keep the switch that a change does not name, and never overwrite a change", async () => {
    const store = createMemoryStore();
    await changeControl(store, { mode: "shadow" }, MADE);
    await changeControl(store, { cadence: 45 }, MADE);
    await changeControl(store, { cadence: "paused" }, MADE);
    assert.deepEqual(await readControl(store), { schemaVersion: 1, seq: 3, cadence: "paused", mode: "shadow", ...MADE });
    await changeControl(store, { cadence: 60 }, MADE);
    assert.deepEqual(inForce("live", await readControl(store)), { mode: "shadow", cadence: 60 }, "the mode survives the pause");
    assert.deepEqual([...store.objects.keys()], ["control/000001.json", "control/000002.json", "control/000003.json", "control/000004.json"]);
  });

  it("read the tenth change after the ninth, through the real R2 client too", async () => {
    const store = createOnlyStore(createFakeR2().bucket);
    for (let n = 1; n <= 12; n++) await changeControl(store, { cadence: CADENCES[n % 4]! }, MADE);
    assert.deepEqual([(await readControl(store))!.seq, (await readControl(store))!.cadence], [12, 10]);
  });

  it("let one of two changes at the same moment win, and tell the other", async () => {
    const store = createMemoryStore();
    const both = await Promise.allSettled([changeControl(store, { cadence: "paused" }, MADE), changeControl(store, { cadence: 60 }, MADE)]);
    assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    assert.match(String((both.find((r) => r.status === "rejected") as PromiseRejectedResult).reason), /at the same moment/);
    assert.equal(store.objects.size, 1);
  });

  it("refuse any record that is not exactly one of theirs, and stop instead of guessing", async () => {
    const good = { schemaVersion: 1, seq: 1, cadence: 25, mode: "shadow", ...MADE };
    const read = async (value: unknown, key = "control/000001.json") => {
      const store = createMemoryStore();
      store.objects.set(key, encode(value));
      return readControl(store);
    };
    assert.deepEqual(await read(good), good);
    const { by: _by, ...unsigned } = good;
    const bad: readonly unknown[] = [
      "", "null", "[]", "{", unsigned, { ...good, note: "x" }, { ...good, schemaVersion: 2 }, { ...good, seq: 0 }, { ...good, seq: 2 }, { ...good, seq: "1" },
      { ...good, cadence: 5 }, { ...good, cadence: 0 }, { ...good, cadence: "25" }, { ...good, cadence: "Paused" }, { ...good, cadence: null },
      { ...good, mode: "LIVE" }, { ...good, mode: "direct" }, { ...good, mode: null }, { ...good, atUtc: "today" }, { ...good, atUtc: "2026-02-30T00:00:00Z" }, { ...good, by: "a b" }, { ...good, by: "" },
    ];
    for (const value of bad) await assert.rejects(read(value), Error, JSON.stringify(value));
    await assert.rejects(read(good, "control/1.json"), /not the name of a control record/);
    await assert.rejects(read({ ...good, seq: 0 }, "control/000000.json"), /holds another number/);
    // Unsorted list results still pick the highest sequence number.
    const unsorted = createMemoryStore();
    unsorted.objects.set("control/000002.json", encode({ ...good, seq: 2, cadence: 45 }));
    unsorted.objects.set("control/000001.json", encode(good));
    const shuffledStore = { ...unsorted, list: async () => ["control/000002.json", "control/000001.json"] };
    assert.equal((await readControl(shuffledStore))?.seq, 2);
  });

  it("degrades unknown runtime modes to shadow in inForce and rejects invalid clock slots", () => {
    assert.deepEqual(inForce("LIVE" as unknown as "live", null), { mode: "shadow", cadence: 10 });
    assert.deepEqual(inForce("" as unknown as "live", { cadence: 25, mode: "live" }), { mode: "shadow", cadence: 25 });
    assert.throws(() => inForce("live", { cadence: 7 as unknown as Cadence, mode: "live" }), /cadence/);
    assert.throws(() => slotOf(new Date("not-a-date"), 10), RangeError);
    assert.throws(() => slotOf(new Date(NOW), 0), RangeError);
    assert.throws(() => slotOf(new Date(NOW), -10), RangeError);
    assert.throws(() => slotOf(new Date(NOW), Number.NaN), RangeError);
    assert.throws(() => easternToUtc("2026-2-10", "08:30"), RangeError);
    assert.throws(() => easternToUtc("2026-12-10", "8:30"), RangeError);
  });

  it("can be set again after a broken record, when both are named", async () => {
    const store = createMemoryStore();
    store.objects.set("control/000001.json", encode({ mode: "live" }));
    await assert.rejects(changeControl(store, { cadence: 25 }, MADE), Error, "the other switch is unknown");
    await assert.rejects(claimNow(store, "live", new Date(NOW), { clock: "x", runId: "1" }));
    await changeControl(store, { cadence: 25, mode: "shadow" }, MADE);
    assert.deepEqual(inForce("live", await readControl(store)), { mode: "shadow", cadence: 25 });
  });

  it("take only the words of the owner's plan", () => {
    assert.deepEqual(["10", "25", "45", "60", "paused"].map(cadenceOf), [...CADENCES, "paused"]);
    assert.deepEqual(["5", "010", "10 ", "1e1", "", "Paused", "off"].map(cadenceOf), Array(7).fill(null));
    assert.deepEqual(["off", "shadow", "live", "draft", "direct"].map(modeWord), ["off", "shadow", "live", "shadow", "live"]);
    assert.deepEqual(["", "Live", "constructor", "toString"].map(modeWord), Array(4).fill(null));
    for (const [args, says] of [[["--cadence", "20"], /'20' is no cadence/], [["--mode", "on"], /'on' is no mode/], [["--cadence"], /needs a value/]] as const) {
      const run = spawnSync(process.execPath, ["scripts/newsroom.ts", "control", ...args], { encoding: "utf8" });
      assert.equal(run.status, 2, run.stderr);
      assert.match(run.stderr, says);
    }
  });
});

describe("the cadence", () => {
  const start = Date.parse("2026-12-24T00:00:00Z");
  const ticks = Array.from({ length: (24 * 60) / TICK_MINUTES }, (_, i) => start + i * TICK_MINUTES * MINUTE);

  it("starts one run for each slot, exactly that many minutes apart", () => {
    assert.equal(CLOCK.cron, `*/${TICK_MINUTES} * * * *`, "the cron is the tick");
    for (const cadence of CADENCES) {
      assert.equal(cadence % TICK_MINUTES, 0);
      const starts = ticks.filter((t) => workflowsFor(t, { mode: "live", cadence }).includes("newsroom-sense.yml"));
      assert.ok(Math.abs(starts.length - 1440 / cadence) < 1, `${starts.length} runs a day at ${cadence}`);
      assert.deepEqual([...new Set(starts.slice(1).map((t, i) => (t - starts[i]!) / MINUTE))], [cadence]);
      const late = ticks.filter((t) => workflowsFor(t + 20_000, { mode: "live", cadence }).includes("newsroom-sense.yml"));
      assert.deepEqual(late, starts, "a tick that comes seconds late still counts");
      const drafts = ticks.filter((t) => workflowsFor(t, { mode: "live", cadence }).includes("newsroom-draft.yml"));
      assert.equal(drafts.length, 24, "drafts keep their own hour");
    }
    for (const cadence of [...CADENCES, "paused"] as const) assert.deepEqual(ticks.flatMap((t) => workflowsFor(t, { mode: "off", cadence })), []);
  });

  it("gives each slot to one run, whichever clock starts it", async () => {
    const store = createMemoryStore();
    await changeControl(store, { cadence: 25, mode: "shadow" }, MADE);
    const run = { clock: "test", runId: "1" };
    const claims: number[] = [];
    // A run for every minute of a day: far more than both clocks start.
    for (let m = 0; m < 1440; m++) if ((await claimNow(store, "live", new Date(start + m * MINUTE), run)).isOurs) claims.push(m);
    assert.deepEqual([...new Set(claims.slice(2).map((m, i) => m - claims[i + 1]!))], [25]);
    const after = new Date(start + 2_000 * MINUTE);
    assert.equal((await claimNow(store, "live", after, run)).isOurs, true);
    await changeControl(store, { cadence: "paused" }, MADE);
    assert.deepEqual(await claimNow(store, "live", new Date(after.getTime() + 60 * MINUTE), run), { isOurs: false, note: "The newsroom is paused" });
    await changeControl(store, { cadence: 10 }, MADE);
    assert.equal((await claimNow(store, "live", new Date(after.getTime() + 60 * MINUTE), run)).isOurs, true, "it goes on after the pause");
    assert.deepEqual(await claimNow(store, "off", new Date(after.getTime() + 90 * MINUTE), run), { isOurs: false, note: "The newsroom is off" });
  });
});

describe("the clock", () => {
  const at = Date.parse("2026-12-24T15:00:00Z");
  const started = async (bucket: ClockBucket, scheduledTime: number): Promise<readonly string[]> => {
    const sent: string[] = [];
    const FETCH = (async (url: string | URL | Request) => (sent.push(/workflows\/([a-z-]+)\.yml/.exec(String(url))![1]!), new Response(null, { status: 204 }))) as typeof fetch;
    await clock.scheduled({ scheduledTime }, { REPO: "o/r", DISPATCH_TOKEN: "t", NEWSROOM_R2: bucket, FETCH });
    return sent;
  };

  it("obeys a change from the next tick, however many changes there are", async () => {
    const store = createMemoryStore();
    const change = (cadence: Cadence) => changeControl(store, { cadence }, MADE);
    const bucket = bindingOf(store);
    assert.deepEqual(await started(bucket, at + 10 * MINUTE), ["newsroom-sense"]);
    for (const cadence of [25, 45, 10, 60] as const) await change(cadence);
    assert.deepEqual(await started(bucket, at + 10 * MINUTE), []);
    assert.deepEqual(await started(bucket, at), ["newsroom-sense", "newsroom-draft"]);
    await change("paused");
    assert.deepEqual(await started(bucket, at), []);
    await change(10);
    await changeControl(store, { mode: "off" }, MADE);
    assert.deepEqual(await started(bucket, at), []);
  });

  it("starts nothing when the switches cannot be read", async () => {
    const store = createMemoryStore();
    store.objects.set("control/000001.json", encode({ mode: "live" }));
    await assert.rejects(started(bindingOf(store), at));
    const endless: ClockBucket = { get: async () => null, list: async () => ({ objects: [], truncated: true, cursor: "x" }) };
    await assert.rejects(started(endless, at), /too many objects/);
  });
});

describe("a run that is already going", () => {
  const tables = readTables(fs.readFileSync("newsroom/topics.json", "utf8"), fs.readFileSync("newsroom/impact.json", "utf8"));
  const release = archivedReleases("cpi").find((r) => r.url.includes("cpi_12102026"))!;
  const KEY = "bls:cpi:2026-11";
  const TRACK = "bls-cpi@1";
  const seen: Observation = { id: "cpi", sourceId: "bls-cpi", externalId: "1", title: "CPI for all items decreases 0.1% in November; gasoline falls", url: release.url, firstSeenUtc: "2026-12-10T13:35:00Z", claimedUtc: "2026-12-10T13:00:44Z", snapshotKey: "x" };
  const brief = composeRelease({ key: KEY, template: "bls-cpi", period: "2026-11", url: release.url, file: "0.html", secondFile: null, problem: null }, NOW, () => release.excerpt).brief!;
  const outcomes: readonly Outcome[] = [
    { key: KEY, lane: "A", track: TRACK, result: { brief } },
    { key: KEY, lane: "A", track: TRACK, result: { problem: "HTTP 503", isFinal: false } },
  ];
  const decided = async (): Promise<MemoryStore> => {
    const store = createMemoryStore();
    for (const n of [1, 2, 3]) await recordShadow(store, TRACK, { eventKey: `bls:cpi:2026-0${n}`, atUtc: `2026-0${n + 1}-10T14:00:00Z`, clean: true, detail: "" });
    await decideAll(store, [{ sourceId: "bls-cpi", problem: null, slots: [], observations: [seen] }], { nowUtc: NOW, tables, briefSlugs: new Set() });
    return store;
  };

  it("records and publishes nothing once the owner pauses, and the event goes live after the pause", async () => {
    const store = await decided();
    const before = store.objects.size;
    for (const outcome of outcomes) assert.deepEqual([(await settle(store, outcome, "off", NOW)).state, (await settle(store, outcome, "off", NOW)).brief], ["waiting", null]);
    assert.equal(store.objects.size, before, "no step, no failed try and no shadow record");
    assert.deepEqual((await openWork(store)).a.map((w) => w.key), [KEY]);
    assert.equal(await cleanStreak(store, TRACK), 3);
    assert.equal((await settle(store, outcomes[0]!, "live", NOW)).state, "published");
  });

  it("sends a lost brief again once an hour at every cadence, and only in live mode", async () => {
    const store = await decided();
    await settle(store, outcomes[0]!, "live", NOW);
    assert.equal((await awaitingRelease(store)).length, 1);
    const sentAt = async (now: InForce, minutes: number) => (await stalledBriefs(store, new Date(Date.parse(NOW) + minutes * MINUTE).toISOString(), now)).length;
    for (const cadence of CADENCES) {
      for (const offset of [0, 7, 9]) {
        const sent: number[] = [];
        for (let m = offset; m < 600; m += cadence) if ((await sentAt({ mode: "live", cadence }, m)) > 0) sent.push(m);
        assert.ok(sent[0]! >= 60 && sent[0]! < 60 + 60, `first at ${sent[0]} with ${cadence}`);
        assert.equal(new Set(sent.map((m) => Math.floor(m / 60))).size, sent.length, `twice in one hour at ${cadence}`);
        assert.ok(sent.slice(1).every((m, i) => m - sent[i]! <= 60 + cadence), `a gap at ${cadence}: ${sent.join()}`);
      }
    }
    assert.deepEqual([await sentAt({ mode: "shadow", cadence: 10 }, 65), await sentAt({ mode: "off", cadence: "paused" }, 65)], [0, 0]);
    assert.equal((await eventSteps(store, KEY)).at(-1)!.state, "READY");
  });

  it("is reported with the switches in force", async () => {
    const report = async (now: InForce) => statusReport(await buildStatus(createMemoryStore(), { nowUtc: NOW, now, expected: [], laneBTrack: "lane-b@1" }), NOW);
    assert.match(await report({ mode: "shadow", cadence: 45 }), /^Mode: \*\*shadow\*\*, every 45 minutes\. Last run: never\./);
    assert.match(await report({ mode: "off", cadence: "paused" }), /^Mode: \*\*paused\*\*\..*\n\nNothing needs a person\./);
  });
});

describe("the workflows", () => {
  const workflow = (name: string): string => fs.readFileSync(`.github/workflows/${name}`, "utf8");

  it("offer every position of the switches, to the owner alone", () => {
    const yaml = workflow("newsroom-control.yml");
    const optionsOf = (input: string): readonly string[] => [...new RegExp(`\\n      ${input}:\\n(?:        .*\\n)*?        options:\\n((?:          - .*\\n)+)`).exec(yaml)![1]!.matchAll(/- "?([a-z0-9]+)"?/g)].map((m) => m[1]!);
    assert.deepEqual(optionsOf("cadence"), ["keep", ...CADENCES.map(String), "paused"]);
    assert.deepEqual(optionsOf("mode"), ["keep", ...MODES]);
    assert.match(yaml, /if: \$\{\{ github\.actor != github\.repository_owner \|\| github\.triggering_actor != github\.repository_owner \}\}/);
    assert.ok(!/^concurrency:/m.test(yaml), "GitHub would drop a waiting change");
    assert.ok(!/^\s+run:.*\$\{\{/m.test(yaml), "no input is pasted into a shell");
  });

  it("ask the switches before a revision is published", () => {
    const yaml = workflow("source-watch.yml");
    const [, switches, publish] = /\n  switches:\n([^]*)\n  publish-revisions:\n([^]*)/.exec(yaml)!;
    assert.match(switches!, /node scripts\/newsroom\.ts control$/m);
    assert.ok(!/contents: write|github\.token/.test(switches!));
    assert.match(publish!, /needs: \[source-watch, switches\]\n    if: \$\{\{ !cancelled\(\) && needs\.switches\.outputs\.mode == 'live' \}\}/);
    assert.ok(!publish!.includes("NEWSROOM_R2"));
  });
});
