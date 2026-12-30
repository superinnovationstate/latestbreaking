/** From first sight to a live page: crashes, races, shadow, promotion, reports, and the walls between the jobs (NEWSROOM D2 to D5). */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import clock, { workflowsFor, type ClockBucket } from "../../edge/clock/src/index.ts";
import { briefProblems } from "../../packages/newsroom/src/checks.ts";
import type { BriefDocument } from "../../packages/newsroom/src/claims.ts";
import { readTables } from "../../packages/newsroom/src/decide.ts";
import { awaitingRelease, decideAll, expireHolds, openWork, settle, stalledBriefs, type Outcome } from "../../packages/newsroom/src/desk.ts";
import { claimSlot, eventSteps, type Observation } from "../../packages/newsroom/src/ledger.ts";
import { inForce, modeOf, type InForce } from "../../packages/newsroom/src/control.ts";
import { cleanStreak, CLEAN_RUNS, mayPublish, recordShadow } from "../../packages/newsroom/src/promotion.ts";
import type { SensedSource } from "../../packages/newsroom/src/sense.ts";
import { attention, buildStatus, statusReport, weeklyAudit } from "../../packages/newsroom/src/status.ts";
import { deployClock } from "../../scripts/deploy-clock.ts";
import type { GitHubTarget } from "../../scripts/lib/github.ts";
import { loadModels } from "../../scripts/lib/models.ts";
import { seal, unseal } from "../../scripts/lib/seal.ts";
import { composeRelease } from "../../scripts/newsroom-parse.ts";
import { confirmReleases, outcomeForDraft, outcomesFor, postStatus, STATUS_TITLE } from "../../scripts/newsroom.ts";
import { archivedReleases, edited } from "../helpers/briefFixtures.ts";
import { runLaneB, SOURCE } from "../helpers/laneB.ts";
import { createMemoryStore, type MemoryStore } from "../helpers/memoryStore.ts";

const NOW = "2026-12-10T14:00:00Z";
const tables = readTables(fs.readFileSync("newsroom/topics.json", "utf8"), fs.readFileSync("newsroom/impact.json", "utf8"));
const release = archivedReleases("cpi").find((r) => r.url.includes("cpi_12102026"))!;
const KEY = "bls:cpi:2026-11";
const TRACK = "bls-cpi@1";
const LIVE: InForce = { mode: "live", cadence: 10 };
const cpi: Observation = { id: "cpi", sourceId: "bls-cpi", externalId: "1", title: "CPI for all items decreases 0.1% in November; gasoline falls", url: release.url, firstSeenUtc: "2026-12-10T13:35:00Z", claimedUtc: "2026-12-10T13:00:44Z", snapshotKey: "x" };
const sensed = (...observations: Observation[]): readonly SensedSource[] => observations.map((o) => ({ sourceId: o.sourceId, problem: null, slots: [], observations: [o] }));
const decideNow = (store: MemoryStore, items: readonly SensedSource[] = sensed(cpi), nowUtc = NOW) => decideAll(store, items, { nowUtc, tables, briefSlugs: new Set() });
const states = async (store: MemoryStore, key = KEY) => (await eventSteps(store, key)).map((s) => s.state);

const work = { key: KEY, template: "bls-cpi", period: "2026-11", url: release.url };
const compose = (over: Partial<typeof work> = {}, html = release.excerpt) => composeRelease({ ...work, ...over, file: "0.html", secondFile: null, problem: null }, NOW, () => html);
const brief: BriefDocument = compose().brief!;
const outcome = (result: Outcome["result"] = { brief }): Outcome => ({ key: KEY, lane: "A", track: TRACK, result });
const promoted = async (store: MemoryStore): Promise<void> => {
  for (const n of [1, 2, 3]) await recordShadow(store, TRACK, { eventKey: `bls:cpi:2026-0${n}`, atUtc: `2026-0${n + 1}-10T14:00:00Z`, clean: true, detail: "" });
};

describe("the desk", () => {
  it("takes a release from first sight to a finished brief, in shadow", async () => {
    const store = createMemoryStore();
    assert.deepEqual((await decideNow(store)).decided.map((d) => d.key), [KEY]);
    assert.deepEqual((await openWork(store)).a, [work]);
    assert.deepEqual(briefProblems(brief), []);
    const settled = await settle(store, outcome(), "shadow", NOW);
    assert.deepEqual([settled.state, settled.brief], ["shadow", null], "nothing is published");
    assert.deepEqual(await states(store), ["OBSERVED", "DECIDED", "PACKED", "DRAFTED", "CHECKED", "READY"]);
    assert.deepEqual((await openWork(store)).a, []);
    assert.equal(await cleanStreak(store, TRACK), 1);
    assert.equal((await decideNow(store)).decided.length, 0, "a second look decides nothing again");
  });

  it("finishes after a stop at any point, with one decision and one brief", async () => {
    const whole = createMemoryStore();
    await decideNow(whole);
    await settle(whole, outcome(), "shadow", NOW);
    for (let writes = 0; writes < whole.objects.size; writes++) {
      const store = createMemoryStore();
      store.crashAfter = writes;
      try {
        await decideNow(store);
        await settle(store, outcome(), "shadow", NOW);
      } catch {
        // The run was stopped here. The next one starts from the beginning.
      }
      store.crashAfter = Infinity;
      await decideNow(store);
      if ((await openWork(store)).a.length > 0) await settle(store, outcome(), "shadow", NOW);
      const steps = await states(store);
      assert.equal(steps.at(-1), "READY", `stopped after ${writes} writes: ${steps.join()}`);
      assert.equal(steps.filter((s) => s === "READY").length, 1);
      assert.equal(steps.filter((s) => s === "DECIDED").length, 1);
    }
  });

  it("lets one of two runs finish an event", async () => {
    const store = createMemoryStore();
    await Promise.all([decideNow(store), decideNow(store)]);
    assert.deepEqual(await states(store), ["OBSERVED", "DECIDED"]);
    const both = await Promise.all([settle(store, outcome(), "shadow", NOW), settle(store, outcome(), "shadow", NOW)]);
    assert.deepEqual(both.map((s) => s.state).sort(), ["shadow", "taken"]);
  });

  it("reports one event from two sources once, and keeps both sightings", async () => {
    const store = createMemoryStore();
    const law = (sourceId: string, id: string): Observation => ({ ...cpi, id, sourceId, title: "Public Law 119 - 200 - Income Tax Credit Act", url: "https://www.govinfo.gov/app/details/PLAW-119publ200", claimedUtc: NOW });
    await decideNow(store, sensed(law("govinfo-laws", "a"), law("white-house-actions", "b")));
    assert.deepEqual((await store.list("observations/")).length, 2);
    assert.equal((await store.list("events/")).filter((k) => k.endsWith("0002.json")).length, 1);
  });

  it("tries a failing release three times, then ends it and stops the clean count", async () => {
    const store = createMemoryStore();
    await recordShadow(store, TRACK, { eventKey: "bls:cpi:2026-10", atUtc: "2026-11-10T14:00:00Z", clean: true, detail: "" });
    await decideNow(store);
    const failing = outcome({ problem: "HTTP 503", isFinal: false });
    for (const open of [1, 1, 0]) {
      assert.equal((await settle(store, failing, "live", NOW)).state, "failed");
      assert.equal((await openWork(store)).a.length, open);
    }
    assert.equal((await states(store)).at(-1), "DEAD_LETTER");
    assert.equal(await cleanStreak(store, TRACK), 0);
  });

  it("counts a failed try for each release when the job before gave nothing", () => {
    assert.deepEqual(outcomesFor([work], null), [{ key: KEY, lane: "A", track: TRACK, result: { problem: "the job before gave no result", isFinal: false } }]);
    assert.ok("brief" in outcomesFor([work], [compose()])[0]!.result);
  });

  it("checks a finished brief again, and refuses one that is false or for another event", async () => {
    const store = createMemoryStore();
    await promoted(store);
    await decideNow(store);
    const wrong = edited(brief, (d) => (d.title.phrases = [{ text: "Consumer Prices Fell 9.9%" }]));
    const refused = await settle(store, outcome({ brief: wrong }), "live", NOW);
    assert.deepEqual([refused.state, refused.brief], ["held", null]);
    const other = createMemoryStore();
    await promoted(other);
    await decideNow(other);
    assert.equal((await settle(other, outcome({ brief: { ...brief, eventKey: "bls:cpi:2026-10" } }), "live", NOW)).state, "held");
  });

  it("ends a hold after 72 hours", async () => {
    const store = createMemoryStore();
    const yearly: Observation = { ...cpi, id: "y", sourceId: "irs-news", title: "401(k) limit increases to $26,000 for 2028", url: "https://www.irs.gov/newsroom/a-made-up-address-for-this-test", claimedUtc: NOW };
    await decideNow(store, sensed(yearly));
    assert.deepEqual(await expireHolds(store, "2026-12-13T13:59:00Z"), []);
    assert.equal((await expireHolds(store, "2026-12-13T14:00:00Z")).length, 1);
    assert.deepEqual(await expireHolds(store, "2026-12-14T14:00:00Z"), []);
  });
});

describe("one release in the container", () => {
  it("becomes a brief, or a reason", () => {
    assert.equal(compose().problem, null);
    assert.match(compose({ period: "2026-12" }).problem ?? "", /is for 2026-11, not 2026-12/);
    assert.match(compose({}, "<html>We moved</html>").problem ?? "", /release date/);
    assert.equal(composeRelease({ ...work, file: null, secondFile: null, problem: "HTTP 403" }, NOW, () => "").problem, "HTTP 403");
  });
});

describe("shadow and promotion", () => {
  it("starts in shadow whatever the setting says, unless it says exactly live or off", () => {
    assert.deepEqual([undefined, "", "LIVE", "true", "live ", "live", "off", "shadow"].map(modeOf), ["shadow", "shadow", "shadow", "shadow", "shadow", "live", "off", "shadow"]);
  });

  it("publishes a template only after three clean releases in a row at this version", async () => {
    const store = createMemoryStore();
    const record = (n: number, clean: boolean, track: `${string}@${string}` = TRACK) => recordShadow(store, track, { eventKey: `bls:cpi:2026-0${n}`, atUtc: `2026-0${n + 1}-10T14:00:00Z`, clean, detail: "" });
    const allowed = async (mode: "shadow" | "live" = "live") => (await mayPublish(store, "A", TRACK, mode)).allowed;
    await record(1, true);
    await record(2, true);
    assert.equal(await allowed(), false);
    await record(3, true, "bls-cpi@2");
    assert.equal(await allowed(), false, "another version counts for itself");
    await record(3, true);
    assert.deepEqual([await allowed(), await allowed("shadow")], [true, false]);
    await record(4, false);
    assert.equal(await allowed(), false, "an error sends it back");
    for (const n of [5, 6, 7]) await record(n, true);
    assert.equal(await allowed(), true);
    assert.deepEqual(CLEAN_RUNS, { A: 3, B: 60 });
  });

  it("sends a promoted brief on, sees it live, and sends it again when the release got lost", async () => {
    const store = createMemoryStore();
    await promoted(store);
    await decideNow(store);
    const settled = await settle(store, outcome(), "live", NOW);
    assert.deepEqual([settled.state, settled.brief?.slug], ["published", "cpi-november-2026"]);
    assert.deepEqual((await awaitingRelease(store)).map((e) => e.slug), ["cpi-november-2026"]);
    assert.deepEqual(await stalledBriefs(store, "2026-12-10T14:50:00Z", LIVE), []);
    assert.deepEqual(await stalledBriefs(store, "2026-12-10T15:20:00Z", LIVE), [], "once an hour, not at every slot");
    assert.deepEqual((await stalledBriefs(store, "2026-12-10T15:05:00Z", LIVE)).map((b) => b.slug), ["cpi-november-2026"]);
    assert.deepEqual(await confirmReleases(store, "2026-12-10T14:20:00Z", async () => 404), []);
    assert.deepEqual(await confirmReleases(store, "2026-12-10T14:30:00Z", async (url) => (url === "https://latestbreaking.com/news/cpi-november-2026" ? 200 : 404)), ["cpi-november-2026"]);
    assert.equal((await states(store)).at(-1), "LIVE");
    assert.deepEqual(await stalledBriefs(store, "2026-12-10T16:05:00Z", LIVE), []);
  });
});

describe("the status report", () => {
  const expected = [{ key: KEY, template: "bls-cpi", dueUtc: "2026-12-10T13:30:00Z" }];
  const report = async (store: MemoryStore, nowUtc = NOW) => {
    const status = await buildStatus(store, { nowUtc, now: LIVE, expected, laneBTrack: "lane-b@1" });
    return { status, text: statusReport(status, nowUtc), needs: attention(status, nowUtc) };
  };
  const started = async (): Promise<MemoryStore> => {
    const store = createMemoryStore();
    for (const at of ["2026-12-01T00:00:00Z", "2026-12-10T13:50:00Z"]) await claimSlot(store, at, { clock: "github", runId: "1", atUtc: at });
    return store;
  };

  it("counts, and holds neither a title from outside nor a draft", async () => {
    const store = await started();
    await promoted(store);
    await decideNow(store);
    await settle(store, outcome(), "live", NOW);
    await confirmReleases(store, "2026-12-10T14:05:00Z", async () => 200);
    const { status, text, needs } = await report(store, "2026-12-10T14:05:00Z");
    assert.deepEqual([status.events.get("LIVE"), status.minutesToLive, needs], [1, [30], []]);
    assert.match(text, /30 minutes at the median/);
    assert.ok(!text.includes("gasoline") && !text.includes("decreases"));
  });

  it("names a missed release, silent clocks and pages that need a person", async () => {
    const store = await started();
    assert.deepEqual((await report(store, "2026-12-10T14:29:00Z")).needs, []);
    assert.match((await report(store, "2026-12-10T14:31:00Z")).needs.join(), /Missed: `bls:cpi:2026-11`/);
    assert.match((await report(store, "2026-12-10T16:00:00Z")).needs.join(), /No run in the last 2 hours/);
    await decideNow(store, sensed({ ...cpi, id: "y", sourceId: "irs-news", title: "Interest rates increase for the first quarter of 2027", url: "https://www.irs.gov/newsroom/a-made-up-address-for-this-test", claimedUtc: NOW }));
    assert.match((await report(store)).needs.join(), /`estimated-tax-safe-harbor`/);
    assert.deepEqual(attention({ ...(await report(store)).status, now: { mode: "off", cadence: "paused" } }, NOW), []);
  });

  it("lists in the weekly audit what was never seen, or seen a day late, since the newsroom began", async () => {
    const store = await started();
    assert.match(weeklyAudit((await report(store, "2026-12-14T14:00:00Z")).status), /never seen: `bls:cpi:2026-11`/);
    await decideNow(store, sensed({ ...cpi, firstSeenUtc: "2026-12-12T14:00:00Z" }), "2026-12-12T14:00:00Z");
    const audit = weeklyAudit((await report(store, "2026-12-14T14:00:00Z")).status);
    assert.match(audit, /more than a day late: `bls:cpi:2026-11`/);
    assert.ok(!audit.includes("never seen"));
    const fresh = createMemoryStore();
    await claimSlot(fresh, "2026-12-12T00:00:00Z", { clock: "x", runId: "1", atUtc: NOW });
    await decideNow(fresh, sensed(cpi), "2026-12-12T14:00:00Z");
    assert.match(weeklyAudit((await report(fresh, "2026-12-14T14:00:00Z")).status), /was seen within a day/, "a release from before the first run is no miss");
  });

  it("rewrites one issue, and comments only on something new", async () => {
    const calls: string[] = [];
    let issue: { number: number; title: string; body: string } | null = null;
    const target: GitHubTarget = {
      repo: "o/r",
      token: "t",
      fetchFn: async (url, init) => {
        const method = init?.method ?? "GET";
        const route = new URL(String(url)).pathname.replace("/repos/o/r", "");
        const body = JSON.parse(String(init?.body ?? "{}")) as { title: string; body: string };
        if (method === "GET") return Response.json(issue === null ? [] : [issue]);
        calls.push(`${method} ${route}`);
        if (route === "/issues") issue = { number: 5, title: body.title, body: body.body };
        else if (method === "PATCH") issue!.body = body.body;
        return Response.json({});
      },
    };
    const post = async (needs: readonly string[], audit: string | null = null) => {
      calls.length = 0;
      await postStatus(target, { report: needs.join("\n"), needs, audit });
      return [...calls];
    };
    assert.deepEqual(await post([]), ["POST /issues"]);
    assert.equal(issue!.title, STATUS_TITLE);
    assert.deepEqual(await post(["Missed: a"]), ["PATCH /issues/5", "POST /issues/5/comments"]);
    assert.deepEqual(await post(["Missed: a"]), ["PATCH /issues/5"]);
    assert.deepEqual(await post(["Missed: a"], "audit"), ["PATCH /issues/5", "POST /issues/5/comments"]);
  });
});

describe("the sealed draft", () => {
  const key = Buffer.alloc(32, 7);
  it("opens only with its key, in its own run, and unchanged", () => {
    const sealed = seal({ brief: "secret text" }, key, "run-1");
    assert.ok(!Buffer.from(sealed, "base64").toString("latin1").includes("secret"));
    assert.deepEqual(unseal(sealed, key, "run-1"), { brief: "secret text" });
    assert.throws(() => unseal(sealed, Buffer.alloc(32, 8), "run-1"));
    assert.throws(() => unseal(sealed, key, "run-2"));
    const bytes = Buffer.from(sealed, "base64");
    bytes[bytes.length - 1]! ^= 1;
    assert.throws(() => unseal(bytes.toString("base64"), key, "run-1"));
    assert.notEqual(seal({}, key, "x"), seal({}, key, "x"));
    assert.throws(() => seal({}, Buffer.alloc(16, 1), "run-1"), /32 bytes/);
    assert.throws(() => seal({}, key, ""), /context/);
    assert.throws(() => unseal("not base64!", key, "run-1"), /valid base64/);
    assert.throws(() => unseal(Buffer.alloc(20, 1).toString("base64"), key, "run-1"), /truncated/);
  });

  it("binds a settled Lane B draft to the picked event and locked models, and breaks promotion ties toward failure", async () => {
    const models = loadModels();
    const { result } = await runLaneB({});
    const laneBBrief = result.brief!;
    const ok = outcomeForDraft(SOURCE, result, models);
    assert.equal(ok.key, SOURCE.eventKey);
    assert.throws(() => outcomeForDraft(SOURCE, { ...result, key: "fr:other" }, models), /does not match picked event/);
    assert.throws(() => outcomeForDraft(SOURCE, { ...result, track: "lane-b@0000000000000000" }, models), /does not match locked track/);
    const wrongPrompt = edited(laneBBrief, (d) => (d.verification!.promptSha256 = "0".repeat(64)));
    assert.throws(() => outcomeForDraft(SOURCE, { ...result, brief: wrongPrompt }, models), /does not match the picked event or locked models/);
    const wrongModels = edited(laneBBrief, (d) => (d.verification!.models = [models.lock.verifier.id, models.lock.drafter.id]));
    assert.throws(() => outcomeForDraft(SOURCE, { ...result, brief: wrongModels }, models), /does not match the picked event or locked models/);
    // Promotion tie-breaker: a failure at the exact same timestamp breaks the clean streak.
    const store = createMemoryStore();
    await recordShadow(store, TRACK, { eventKey: "bls:cpi:2026-01", atUtc: "2026-02-10T14:00:00Z", clean: true, detail: "" });
    await recordShadow(store, TRACK, { eventKey: "bls:cpi:2026-02", atUtc: "2026-02-10T14:00:00Z", clean: false, detail: "bad" });
    assert.equal(await cleanStreak(store, TRACK), 0);
  });
});

describe("the first clock", () => {
  const at = Date.parse("2026-12-24T15:00:00Z");
  const NEWSROOM_R2: ClockBucket = { get: async () => null, list: async () => ({ objects: [], truncated: false }) };
  it("starts the sensing run every ten minutes, and the drafts once an hour", async () => {
    assert.deepEqual([0, 5, 10, 50, 55].map((m) => workflowsFor(at + m * 60_000, inForce("live", null)).length), [2, 0, 1, 1, 0]);
    const sent: string[] = [];
    const FETCH: typeof fetch = async (url, init) => {
      sent.push(`${String(url)} ${String(init?.body)}`);
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer t");
      return new Response(null, { status: 204 });
    };
    await clock.scheduled({ scheduledTime: at + 600_000 }, { REPO: "o/r", DISPATCH_TOKEN: "t", NEWSROOM_R2, FETCH });
    assert.deepEqual(sent, ['https://api.github.com/repos/o/r/actions/workflows/newsroom-sense.yml/dispatches {"ref":"main","inputs":{"clock":"cloudflare"}}']);
  });

  it("tries a busy GitHub three times, and shows a failure without its token", async () => {
    let n = 0;
    const env = (status: number) => ({ REPO: "o/r", DISPATCH_TOKEN: "top-secret", NEWSROOM_R2, FETCH: (async () => (n++, new Response(null, { status }))) as typeof fetch });
    await assert.rejects(clock.scheduled({ scheduledTime: at + 600_000 }, env(502)), (err: Error) => /HTTP 502/.test(err.message) && !err.message.includes("top-secret"));
    assert.equal(n, 3);
    n = 0;
    await assert.rejects(clock.scheduled({ scheduledTime: at + 600_000 }, env(401)));
    assert.equal(n, 1);
  });

  it("is deployed with its token as a secret, and its schedule last", async () => {
    const requests: string[] = [];
    let metadata = "";
    const fetchFn: typeof fetch = async (url, init) => {
      const route = new URL(String(url)).pathname.split("/accounts/a")[1]!;
      requests.push(`${init?.method} ${route}`);
      if (init?.body instanceof FormData) metadata = await (init.body.get("metadata") as Blob).text();
      return init?.method === "GET" ? Response.json({ success: false, errors: [] }, { status: 404 }) : Response.json({ success: true });
    };
    await deployClock({ access: { accountId: "a", apiToken: "t", fetchFn, pause: async () => {} }, repo: "o/r", dispatchToken: "secret", code: Buffer.from("x") });
    assert.deepEqual(requests, ["GET /r2/buckets/latestbreaking-newsroom", "POST /r2/buckets", "PUT /workers/scripts/latestbreaking-newsroom-clock", "PUT /workers/scripts/latestbreaking-newsroom-clock/schedules"]);
    assert.deepEqual((JSON.parse(metadata) as { bindings: unknown[] }).bindings, [{ type: "plain_text", name: "REPO", text: "o/r" }, { type: "r2_bucket", name: "NEWSROOM_R2", bucket_name: "latestbreaking-newsroom" }, { type: "secret_text", name: "DISPATCH_TOKEN", text: "secret" }]);
  });
});

describe("the walls between the jobs", () => {
  /** Job name to its text, for one workflow. */
  const jobsOf = (name: string): ReadonlyMap<string, string> => {
    const yaml = fs.readFileSync(`.github/workflows/${name}`, "utf8").split("\njobs:\n")[1]!;
    return new Map([...yaml.matchAll(/^  ([a-z0-9-]+):\n([^]*?)(?=^  [a-z0-9-]+:\n|(?![^]))/gm)].map((m) => [m[1]!, m[2]!] as const));
  };
  const all = ["newsroom-sense.yml", "newsroom-draft.yml", "newsroom-status.yml", "newsroom-control.yml"].flatMap((name) => [...jobsOf(name)].map(([job, text]) => ({ name: `${name} ${job}`, text })));

  it("read untrusted text only in a container that has no network, no secret and no token", () => {
    const readers = all.filter((j) => j.text.includes("in-container.sh"));
    assert.deepEqual(readers.map((j) => j.name), ["newsroom-sense.yml parse", "newsroom-sense.yml compose", "newsroom-draft.yml pack"]);
    for (const j of readers) assert.ok(!/secrets\.|github\.token|environment:|write/.test(j.text), j.name);
    assert.ok(!all.some((j) => j.text.includes("newsroom-parse.ts")), "nothing runs the readers outside it");
    const script = fs.readFileSync("scripts/in-container.sh", "utf8");
    for (const flag of ["--network none", "--memory 512m", "--read-only", "--cap-drop ALL", "no-new-privileges", "--user 65534", "timeout --kill-after=5 30", "@sha256:"]) assert.ok(script.includes(flag), flag);
  });

  it("give each job one kind of key: the bucket, the model or the repository", () => {
    for (const { name, text } of all) {
      const kinds = [/NEWSROOM_R2/, /ANTHROPIC_API_KEY/, /github\.token/, /SITE_R2|CLOUDFLARE_DEPLOY/].filter((re) => re.test(text)).length;
      assert.ok(kinds <= 1, `${name} holds ${kinds}`);
      assert.ok(!/issues: write[\s\S]*contents: write/.test(text), name);
    }
    assert.ok(!all.some((j) => j.text.includes("SITE_R2")), "no newsroom job can change the site");
  });

  it("have readers that import no package and make no request", () => {
    const seen = new Set<string>();
    const visit = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      const code = fs.readFileSync(file, "utf8");
      assert.ok(!/\bfetch\(|node:(?:https?|net|dns|tls|child_process|dgram)/.test(code.replace(/^import type .*$/gm, "")), `${file} can reach out`);
      for (const [statement, target] of code.matchAll(/^(?:import (?=")|(?:import|export)\b(?! type\b)[^;]*?\bfrom )"([^"]+)";/gms)) {
        if (target!.startsWith(".")) visit(path.join(path.dirname(file), target!));
        else assert.ok(target!.startsWith("node:"), `${file} needs a package: ${statement}`);
      }
    };
    visit(path.join("scripts", "newsroom-parse.ts"));
    assert.ok(seen.has(path.normalize("packages/newsroom/src/releases/cpi.ts")) && seen.has(path.normalize("packages/newsroom/src/adapters/xml.ts")));
  });
});
