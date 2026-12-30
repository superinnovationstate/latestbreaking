/** The Cloudflare zone audit, the pageview archive, the published edge manifest and the feed hub, against stand-ins of their APIs. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { JOURNAL_LOCKS } from "../../edge/worker/deployment.ts";
import { loadEdgeManifest } from "../../edge/worker/src/killSwitch.ts";
import { handleWorkerFetch } from "../../edge/worker/src/index.ts";
import type { BuildManifest } from "../../packages/compiler/src/index.ts";
import { EDGE_MANIFEST } from "../../packages/contracts/src/controlPlane.ts";
import { WEBSUB_HUB } from "../../packages/contracts/src/types.ts";
import { aggregateLogpushNdjson } from "../../packages/step0-telemetry/src/logpushAggregator.ts";
import { auditCloudflareZone, EDGE_03_FORBIDDEN_ON_SETTINGS, matchesAllGoogleCrawlers } from "../../scripts/audit-cf-zone.ts";
import { checkArchive, EXPORTED_FIELDS, provisionArchive } from "../../scripts/pageview-archive.ts";
import { changedFeeds, notifyHub } from "../../scripts/ping-websub.ts";
import { publishEdgeManifest } from "../../scripts/sign-edge-manifest.ts";
import { createEdge, edgeRequest, utcMinutesFromNow } from "../helpers/edgeHarness.ts";
import { createFakeR2 } from "../helpers/fakeR2.ts";
import { createEphemeralSigningContext } from "../helpers/signingFixture.ts";

type Json = Record<string, unknown>;
const ACCOUNT = "0123456789abcdef0123456789abcdef";

describe("audit-cf-zone", () => {
  const SKIP = { action: "skip", expression: "(ip.src.asnum eq 15169)", action_parameters: { ruleset: "current", phases: ["http_request_firewall_managed", "http_request_sbfm"] } };
  const BLOCK = { action: "block", expression: "(cf.threat_score gt 10)" };
  /** Answers by the end of the address. `over` replaces a whole answer. */
  const zone = (over: Readonly<Record<string, unknown>> = {}): typeof fetch =>
    async (input) => {
      const url = new URL(String(input));
      const route = url.pathname.replace("/client/v4", "");
      const name = route.slice(route.lastIndexOf("/") + 1);
      const answers: Record<string, unknown> = {
        ...Object.fromEntries(EDGE_03_FORBIDDEN_ON_SETTINGS.map((s) => [s, { value: "off" }])),
        bot_management: { enable_js: false, crawler_protection: "disabled", fight_mode: false },
        entrypoint: { rules: [SKIP, BLOCK] },
        list: [],
        ...over,
      };
      assert.ok(name === "list" ? route === `/accounts/${ACCOUNT}/rum/site_info/list` : route.startsWith("/zones/z/"), route);
      const result = answers[name];
      if (result instanceof Response) return result.clone();
      const page = Number(url.searchParams.get("page") ?? 1);
      return name === "list" && Array.isArray(result)
        ? Response.json({ success: true, result: result.slice((page - 1) * 50, page * 50), result_info: { total_count: result.length } })
        : Response.json({ success: true, result });
    };
  const audit = (fetchFn: typeof fetch, requireGoogleCrawlerRule = true) => auditCloudflareZone({ zoneId: "z", accountId: ACCOUNT, apiToken: "t", requireGoogleCrawlerRule, fetchFn });
  const fails = async (over: Readonly<Record<string, unknown>>, message: RegExp, required = true): Promise<void> => {
    const { ok, errors } = await audit(zone(over), required);
    assert.equal(ok, false, String(message));
    assert.match(errors.join("\n"), message);
  };

  it("passes only with everything off that rewrites a page or makes a browser prefetch one", async () => {
    assert.deepEqual((await audit(zone())).errors, []);
    for (const required of ["email_obfuscation", "rocket_loader", "automatic_https_rewrites", "polish", "mirage", "speed_brain"]) assert.ok((EDGE_03_FORBIDDEN_ON_SETTINGS as readonly string[]).includes(required), required);
    for (const setting of EDGE_03_FORBIDDEN_ON_SETTINGS) await fails({ [setting]: { value: "on" } }, new RegExp(setting), false);
    await fails({ bot_management: { enable_js: true, crawler_protection: "disabled" } }, /enable_js' is 'true'/, false);
    await fails({ bot_management: { enable_js: false, crawler_protection: "enabled" } }, /crawler_protection' is 'enabled'/, false);
  });

  it("finds a Web Analytics site that injects its beacon into this zone, on any page of the list", async () => {
    const site = (zoneTag: string, over: Json = {}) => ({ auto_install: true, ruleset: { zone_tag: zoneTag, enabled: true }, ...over });
    const others = Array.from({ length: 60 }, () => site("another"));
    assert.equal((await audit(zone({ list: others }))).ok, true);
    await fails({ list: [...others, site("z")] }, /web_analytics\.auto_install' is 'on'/, false);
    assert.equal((await audit(zone({ list: [site("z", { auto_install: false }), site("z", { ruleset: { zone_tag: "z", enabled: false } })] }))).ok, true);
  });

  it("counts an answer that is refused, empty, broken or endless as a failure", async () => {
    for (const name of [...EDGE_03_FORBIDDEN_ON_SETTINGS, "bot_management", "entrypoint", "list"]) {
      await fails({ [name]: new Response("", { status: 403 }) }, /HTTP 403/);
      await fails({ [name]: Response.json({ success: false, result: null }) }, /could not be asked/);
      await fails({ [name]: new Response("<html>") }, /could not be asked/);
    }
    await fails({ polish: null }, /polish' is 'unknown'/);
    await fails({ bot_management: {} }, /enable_js' is 'unknown'/);
    await fails({ list: Response.json({ success: true, result: [] }) }, /another form/);
    await fails({ list: Response.json({ success: true, result: [], result_info: { total_count: -1 } }) }, /another form/);
    await fails({ list: Response.json({ success: true, result: [], result_info: { total_count: 1.5 } }) }, /another form/);
    await fails({ list: Response.json({ success: true, result: [], result_info: { total_count: 1_000_000 } }) }, /too long/);
    const down = await audit(async () => Promise.reject(new Error("offline")));
    assert.ok(!down.ok && down.errors.every((e) => e.includes("offline")));
  });

  it("wants a rule that lets all of Google's crawlers past every check, once pages carry ads", async () => {
    const rules = (...list: readonly object[]) => ({ entrypoint: { rules: list } });
    assert.equal((await audit(zone(rules()), false)).ok, true, "the ad-free site needs no rule");
    for (const [over, message] of [
      [rules(BLOCK), /no enabled WAF 'skip' rule/],
      [rules({ ...SKIP, enabled: false }), /no enabled WAF 'skip' rule/],
      [rules({ ...SKIP, action: "block" }), /no enabled WAF 'skip' rule/],
      [rules(BLOCK, SKIP), /runs before/],
      [rules({ ...SKIP, action_parameters: { phases: SKIP.action_parameters.phases } }), /remaining custom rules/],
      [rules({ ...SKIP, action_parameters: { ruleset: "current" } }), /http_request_firewall_managed/],
      [{ bot_management: { enable_js: false, crawler_protection: "disabled", fight_mode: true } }, /Bot Fight Mode is on/],
      [{ bot_management: { enable_js: false, crawler_protection: "disabled", fight_mode: "on" } }, /Bot Fight Mode has unexpected value/],
      [
        { bot_management: { enable_js: false, crawler_protection: "disabled", sbfm_definitely_automated: "block" }, ...rules({ ...SKIP, action_parameters: { ruleset: "current", phases: ["http_request_firewall_managed"] } }) },
        /does not skip http_request_sbfm/,
      ],
    ] as const) {
      await fails(over, message);
    }
    assert.equal((await audit(zone(rules({ ...BLOCK, enabled: false }, { action: "log", expression: "true" }, SKIP)))).ok, true);
  });

  it("reads the rule's condition, not only the number in it", () => {
    for (const good of ["ip.src.asnum eq 15169", "(ip.geoip.asnum eq 15169)", "(ip.src.asnum in {8075 15169})", "(cf.client.bot)", '(ip.src.asnum eq 15169) or (http.host eq "x")']) assert.equal(matchesAllGoogleCrawlers(good), true, good);
    for (const bad of ["ip.src.asnum ne 15169", "not cf.client.bot", "!cf.client.bot", '(ip.src.asnum eq 15169 and http.user_agent contains "x")', '(http.host eq "x" and (cf.client.bot or ip.src.asnum eq 15169))', 'not (http.host eq "x" or cf.client.bot)', "ip.src.asnum eq 151690", "ip.src.asnum in {115169}", 'http.user_agent contains "15169"', ""]) assert.equal(matchesAllGoogleCrawlers(bad), false, bad);
  });
});

describe("pageview archive (CRIT-07 / A8)", () => {
  const WRITER = { accessKeyId: "a".repeat(32), secretAccessKey: "b".repeat(64) };

  class FakeLogpush {
    locks: unknown = null;
    readonly jobs: Json[] = [];
    readonly requests: string[] = [];
    /** Runs before each answer, and can replace it. */
    intercept: (request: string) => Response | null = () => null;

    readonly access = {
      accountId: ACCOUNT,
      apiToken: "token",
      pause: async () => {},
      fetchFn: (async (input, init) => {
        const method = init?.method ?? "GET";
        const route = new URL(String(input)).pathname.replace(`/client/v4/accounts/${ACCOUNT}`, "");
        this.requests.push(`${method} ${route}`);
        const body = init?.body === undefined ? {} : (JSON.parse(String(init.body)) as Json);
        const answer = ((): unknown => {
          if (route === "/r2/buckets/latestbreaking-worm-journal/lock") {
            // R2 leaves an empty prefix out.
            if (method === "PUT") this.locks = { rules: (body["rules"] as Json[]).map(({ prefix, ...rule }) => (prefix === "" ? rule : { prefix, ...rule })) };
            return this.locks ?? { rules: [] };
          }
          if (route === "/logpush/jobs" && method === "GET") return this.jobs;
          if (route === "/logpush/jobs") this.jobs.push({ id: this.jobs.length + 1, error_message: null, ...body });
          const job = this.jobs.find((j) => j["id"] === Number(route.split("/").at(-1)));
          if (job && method === "PUT") Object.assign(job, body);
          return job ?? {};
        })();
        return this.intercept(`${method} ${route}`) ?? Response.json({ success: true, errors: [], result: answer });
      }) as typeof fetch,
    };
  }

  it("locks the bucket first, makes one job, and corrects that job the next time", async () => {
    const cloud = new FakeLogpush();
    assert.match((await checkArchive(cloud.access)).join("\n"), /lacks its lock 'takedowns-for-good'\n.*lacks its lock 'everything-180-days'\nexpected one Logpush job.*found 0/s);
    cloud.requests.length = 0;
    assert.equal(await provisionArchive(cloud.access, WRITER), "created");
    assert.deepEqual(cloud.requests.filter((r) => !r.startsWith("GET")), ["PUT /r2/buckets/latestbreaking-worm-journal/lock", "POST /logpush/jobs"]);
    const [job] = cloud.jobs;
    assert.equal(job!["destination_conf"], `r2://latestbreaking-worm-journal/pageviews/{DATE}?account-id=${ACCOUNT}&access-key-id=${WRITER.accessKeyId}&secret-access-key=${WRITER.secretAccessKey}`);
    assert.deepEqual([job!["dataset"], job!["enabled"], job!["filter"]], ["workers_trace_events", true, '{"where":{"key":"ScriptName","operator":"eq","value":"latestbreaking-edge"}}']);
    assert.deepEqual(await checkArchive(cloud.access), []);

    job!["enabled"] = false;
    assert.equal(await provisionArchive(cloud.access, WRITER), "updated");
    assert.deepEqual([cloud.jobs.length, cloud.jobs[0]!["enabled"]], [1, true]);
  });

  it("names each thing that would lose, double or expose a pageview", async () => {
    const output = (over: Json): ((cloud: FakeLogpush) => void) => (cloud) => (cloud.jobs[0]!["output_options"] = { ...(cloud.jobs[0]!["output_options"] as Json), ...over });
    const change = (over: Json): ((cloud: FakeLogpush) => void) => (cloud) => void Object.assign(cloud.jobs[0]!, over);
    const cases: ReadonlyArray<readonly [string, (cloud: FakeLogpush) => void, RegExp]> = [
      ["the reader's request is exported", output({ field_names: [...EXPORTED_FIELDS, "Event"] }), /nothing else/],
      ["the log itself is missing", output({ field_names: ["ScriptName", "Outcome", "EventTimestampMs"] }), /nothing else/],
      ["one pageview in ten", output({ sample_rate: 0.1 }), /samples the log/],
      ["another format", output({ output_type: "csv" }), /another format/],
      ["the job is off", change({ enabled: false }), /the job is off/],
      ["staging counts too", change({ filter: "" }), /latestbreaking-edge alone/],
      ["a filter that drops readers", change({ filter: '{"where":{"and":[{"key":"ScriptName","operator":"eq","value":"latestbreaking-edge"},{"key":"Outcome","operator":"eq","value":"ok"}]}}' }), /latestbreaking-edge alone/],
      ["another folder", change({ destination_conf: "r2://latestbreaking-worm-journal/journal/{DATE}?x" }), /does not write to/],
      ["no delivery", change({ error_message: "access denied" }), /last delivery failed/],
      ["a second job", (cloud) => void cloud.jobs.push({ ...cloud.jobs[0]!, id: 9, name: "copy" }), /found 2/],
      ["a shorter lock", (cloud) => (cloud.locks = { rules: [JOURNAL_LOCKS[0], { ...JOURNAL_LOCKS[1], condition: { type: "Age", maxAgeSeconds: 86_400 } }] }), /everything-180-days/],
      ["a lock that is off", (cloud) => (cloud.locks = { rules: [{ ...JOURNAL_LOCKS[0], enabled: false }, JOURNAL_LOCKS[1]] }), /takedowns-for-good/],
    ];
    for (const [name, damage, message] of cases) {
      const cloud = new FakeLogpush();
      await provisionArchive(cloud.access, WRITER);
      damage(cloud);
      const problems = await checkArchive(cloud.access);
      assert.equal(problems.length, 1, `${name}: ${problems.join("; ")}`);
      assert.match(problems[0]!, message, name);
    }
  });

  it("sends the new job once, refuses to guess between two, and shows no secret in an error", async () => {
    const lost = new FakeLogpush();
    lost.intercept = (request) => (request === "POST /logpush/jobs" ? new Response("", { status: 502 }) : null);
    await assert.rejects(provisionArchive(lost.access, WRITER), /HTTP 502/);
    assert.equal(lost.jobs.length, 1, "Cloudflare made the job although its answer was lost");
    lost.intercept = () => null;
    assert.equal(await provisionArchive(lost.access, WRITER), "updated", "the next run finds it");
    assert.equal(lost.jobs.length, 1);

    lost.jobs.push({ ...lost.jobs[0]!, id: 2, name: "copy" });
    await assert.rejects(provisionArchive(lost.access, WRITER), /Delete all but/);

    const echo = new FakeLogpush();
    echo.intercept = (request) =>
      request === "POST /logpush/jobs" ? Response.json({ success: false, errors: [{ code: 1002, message: `bad destination r2://x?access-key-id=${WRITER.accessKeyId}&secret-access-key=${WRITER.secretAccessKey}` }] }, { status: 400 }) : null;
    await assert.rejects(provisionArchive(echo.access, WRITER), (err: Error) => /bad destination/.test(err.message) && !err.message.includes(WRITER.secretAccessKey) && !err.message.includes(WRITER.accessKeyId) && err.cause === undefined);
    echo.intercept = (request) => (request.endsWith("/lock") ? Response.json({ success: false, errors: [] }, { status: 403 }) : null);
    echo.jobs.length = 0;
    await assert.rejects(provisionArchive(echo.access, WRITER), /HTTP 403/);
    assert.equal(echo.jobs.length, 0, "no job without the lock");
  });

  it("stores what the Worker logs in the form that the Step 0 count reads", async () => {
    const edge = createEdge(createEphemeralSigningContext());
    edge.html.objects.set("tools/a.html", "<head></head>a");
    const { ADSENSE_PUBLISHER_ID: _none, ...env } = edge.env;
    for (const init of [{}, {}, { method: "HEAD" }, { country: "DE" }, { headers: { "Sec-Purpose": "prefetch" } }]) await handleWorkerFetch(edgeRequest("/tools/a", init), env);
    // One trace event for each request, with the exported fields only.
    const lines = edge.logs.map((line, i) => JSON.stringify({ EventTimestampMs: i, Logs: [{ Level: "log", Message: [line], TimestampMs: i }], Outcome: "ok", ScriptName: "latestbreaking-edge" }));
    assert.deepEqual(Object.keys(JSON.parse(lines[0]!) as object), [...EXPORTED_FIELDS]);
    const { days, rejectedLines } = aggregateLogpushNdjson([lines.join("\n")]);
    assert.deepEqual([rejectedLines, days.length, days[0]!.utility.usPvs, days[0]!.excludedEvents], [0, 1, 2, 3]);
  });
});

describe("publishing the edge manifest (R3.10 / SIG-10)", () => {
  const ctx = createEphemeralSigningContext();
  const keys = { keyId: "ci-manifest-1", publicKeyPem: ctx.manifest.publicKey, privateKeyPem: ctx.manifest.privateKey };
  const build = (frame: string): BuildManifest => ({
    schemaVersion: 2,
    builtAtUtc: utcMinutesFromNow(0),
    commit: null,
    adBootPath: "/assets/ad-boot.deadbeef.js",
    adBootSha256: "0".repeat(64),
    adBootSriSha384: "sha384-testtesttesttest",
    pages: [],
    calculatorFrames: { a: frame.repeat(64) },
    removedPaths: [],
    files: [],
  });

  it("continues the bucket's own series, and the Worker accepts the result", async () => {
    const r2 = createFakeR2();
    const publish = (frame: string) => publishEdgeManifest({ bucket: r2.bucket, manifest: build(frame), keys, nowUtc: utcMinutesFromNow(0) });
    // More records than the Worker loads, and than one page of the listing holds.
    for (let i = 0; i < 9; i++) assert.equal((await publish(String(i))).sequence, i + 1);
    const edge = createEdge(ctx);
    for (const key of r2.objects.keys()) edge.control.objects.set(key, r2.text(key));
    const state = await loadEdgeManifest(edge.env, Date.now() + 1_000);
    assert.ok(state.kind === "in_force", state.kind === "unavailable" ? state.reason : "");
    assert.deepEqual(state.signedPayloads.map((p) => p.calculatorFrames["a"]![0]), ["8", "7", "6", "5"]);
  });

  it("writes nothing when another run was faster, when an object does not belong, or when a record is not ours", async () => {
    const r2 = createFakeR2();
    const publish = (over: Partial<typeof keys> = {}) => publishEdgeManifest({ bucket: r2.bucket, manifest: build("1"), keys: { ...keys, ...over }, nowUtc: utcMinutesFromNow(0) });
    await publish();
    let raced = false;
    r2.intercept = async ({ method, key }) => {
      if (method === "PUT" && !raced) {
        raced = true;
        r2.objects.set(key, new Uint8Array(Buffer.from("{}")));
      }
      return null;
    };
    await assert.rejects(publish(), /another run signed a manifest first/);
    r2.intercept = async () => null;
    assert.equal(r2.objects.size, 2);
    await assert.rejects(publish(), /unsigned/, "the other record has no signature");
    r2.objects.clear();
    await publish();
    const other = createEphemeralSigningContext().manifest;
    await assert.rejects(publish({ publicKeyPem: other.publicKey, privateKeyPem: other.privateKey }), /invalid_signature/);
    r2.objects.set(`${EDGE_MANIFEST.prefix}../../evil.json`, new Uint8Array(Buffer.from("{}")));
    await assert.rejects(publish(), /Unexpected object/);
    assert.equal(r2.objects.size, 2);
  });
});

describe("WebSub", () => {
  it("announces exactly the feeds whose pages changed", async () => {
    const changes = (over: object) => ({ releaseId: "a", replaced: null, added: [], changed: [], removed: [], ...over });
    assert.deepEqual(changedFeeds(changes({ changed: ["/", "/about", "/news/"] })), []);
    assert.deepEqual(changedFeeds(changes({ added: ["/news/a"], changed: ["/news/b"] })), ["/feeds/news.atom"]);
    assert.deepEqual(changedFeeds(changes({ changed: ["/tools/a"], removed: ["/news/b"] })), ["/feeds/news.atom", "/feeds/tools.atom"]);
    const sent: string[][] = [];
    const hub = (status: number): typeof fetch => async (input, init) => {
      sent.push([String(input), init?.method ?? "GET", String(init?.body)]);
      return new Response(null, { status });
    };
    const notify = (status: number, feeds: readonly string[]) => notifyHub({ canonicalOrigin: "https://latestbreaking.com", feeds, fetchFn: hub(status) });
    await notify(204, []);
    assert.deepEqual(sent, []);
    await notify(204, ["/feeds/news.atom"]);
    assert.deepEqual(sent, [[WEBSUB_HUB, "POST", "hub.mode=publish&hub.url=https%3A%2F%2Flatestbreaking.com%2Ffeeds%2Fnews.atom"]]);
    await assert.rejects(notify(400, ["/feeds/news.atom"]), /HTTP 400/);
    await assert.rejects(notifyHub({ canonicalOrigin: "http://latestbreaking.com", feeds: ["/feeds/news.atom"], fetchFn: hub(204) }), /https:/);
    await assert.rejects(notifyHub({ canonicalOrigin: "https://user:pass@latestbreaking.com", feeds: ["/feeds/news.atom"], fetchFn: hub(204) }), /credentials/);
    await assert.rejects(notify(204, ["/admin"]), /not an allowed cohort feed/);
    await assert.rejects(notify(204, ["//evil.example/feeds/news.atom"]), /not an allowed cohort feed/);
  });
});
