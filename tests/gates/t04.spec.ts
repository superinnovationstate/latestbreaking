import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import zlib from "node:zlib";
import { isForbiddenIp, safeFetchOfficial, SafeFetchError } from "../../packages/contracts/src/safeFetch.ts";
import { documentLimits, SOURCES } from "../../packages/newsroom/src/registry.ts";

describe("Gate T-04 — fetching official data safely (SEC-06 / CRIT-05 / D-52)", () => {
  let server: http.Server;
  let port: number;

  before(async () => {
    server = http.createServer((req, res) => {
      const url = req.url ?? "/";
      if (url === "/ok") {
        assert.equal(req.headers["accept-encoding"], "identity");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ok" }));
        return;
      }
      if (url === "/gzip-bomb") {
        res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip" });
        res.end(zlib.gzipSync(Buffer.from('{"bomb":true}')));
        return;
      }
      if (url === "/brotli-bomb") {
        res.writeHead(200, { "content-type": "text/plain", "content-encoding": "br" });
        res.end(zlib.brotliCompressSync(Buffer.from("compressed")));
        return;
      }
      if (url === "/zipped" || url === "/zip-bomb") {
        assert.equal(req.headers["accept-encoding"], "gzip");
        res.writeHead(200, { "content-type": "text/xml", "content-encoding": "gzip" });
        res.end(zlib.gzipSync(Buffer.from(url === "/zipped" ? "<DIV8/>" : "x".repeat(1_000_000))));
        return;
      }
      if (url === "/echo") {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ method: req.method, type: req.headers["content-type"], agent: req.headers["user-agent"], body: Buffer.concat(chunks).toString("utf8") }));
        });
        return;
      }
      if (url === "/too-large") {
        res.writeHead(200, { "content-type": "application/octet-stream" });
        res.end(Buffer.alloc(2048, 0x41));
        return;
      }
      if (url.startsWith("/hop/")) {
        const n = Number(url.slice("/hop/".length));
        if (n > 0) {
          res.writeHead(302, { location: `/hop/${n - 1}` });
          res.end();
        } else {
          res.writeHead(200, { "content-type": "text/plain" });
          res.end("final-hop");
        }
        return;
      }
      if (url === "/never-answers") return;
      if (url === "/redirect-evil") {
        res.writeHead(302, { location: "https://evil.example.com/payload" });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        port = typeof addr === "object" && addr ? addr.port : 0;
        resolve();
      });
    });
  });

  after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("identifies all non-public IPv4 & IPv6 SSRF/metadata/rebinding targets as forbidden", () => {
    const mustBlock = [
      "127.0.0.1",
      "10.0.0.1",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.1",
      "169.254.169.254", // Cloud metadata
      "100.64.0.1", // CGNAT
      "0.0.0.0",
      "::1",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "::ffff:169.254.169.254",
      "::ffff:127.0.0.1",
      // The same targets in other spellings, and ranges that carry or tunnel an IPv4 address.
      "::ffff:7f00:1",
      "0:0:0:0:0:0:0:1",
      "0:0:0:0:0:ffff:a9fe:a9fe",
      "::127.0.0.1",
      "64:ff9b::a9fe:a9fe",
      "64:ff9b:1::a00:1",
      "2002:a9fe:a9fe::1",
      "2002:7f00:1::",
      "2001::1",
      "2001:0:4136:e378:8000:63bf:3fff:fdd2",
      "2001:10::1",
      "2001:db8::1",
      "2001:0db8::1",
      "3fff::1",
      "3fff:fff::1",
      "fec0::1",
      "ff02::1",
      "100::1",
      "192.88.99.1",
      "198.51.100.7",
      "203.0.113.9",
      "not an address",
    ];
    for (const ip of mustBlock) {
      assert.equal(isForbiddenIp(ip), true, `Expected ${ip} to be blocked`);
    }
    assert.equal(isForbiddenIp("104.18.32.7"), false);
    // Two /24 blocks of 192.0.0.0/16 are special. The rest is public, and whitehouse.gov resolves to it.
    assert.deepEqual(["192.0.0.1", "192.0.2.9", "192.0.66.51", "192.0.1.1"].map(isForbiddenIp), [true, true, false, false]);
    // Real neighbours of the refused ranges stay open.
    for (const ip of ["2606:4700::6812:2007", "2001:4860:4860::8888", "2001:200::1", "2a04:4e42::81", "3ffe::1", "198.51.99.1", "203.0.112.1"]) assert.equal(isForbiddenIp(ip), false, ip);
  });

  it("blocks non-allowlisted hostnames and DNS resolutions to private/metadata IPs", async () => {
    await assert.rejects(
      () =>
        safeFetchOfficial("https://evil.gov/data.json", {
          allowedHostnames: ["api.bls.gov"],
        }),
      (err: unknown) => err instanceof SafeFetchError && err.code === "HOSTNAME_NOT_ALLOWED",
    );

    await assert.rejects(
      () =>
        safeFetchOfficial("https://api.bls.gov/publicAPI/v2/timeseries/data/", {
          allowedHostnames: ["api.bls.gov"],
          dnsResolver: async () => [{ address: "169.254.169.254", family: 4 }],
        }),
      (err: unknown) => err instanceof SafeFetchError && err.code === "FORBIDDEN_IP",
    );
  });

  it("rejects gzip and brotli Content-Encoding UNREAD (CRIT-05) while accepting identity", async () => {
    const baseOpts = {
      allowedHostnames: ["127.0.0.1"],
      allowInsecureLocalhostForTest: true,
      dnsResolver: async () => [{ address: "127.0.0.1", family: 4 as const }],
    };

    const ok = await safeFetchOfficial(`http://127.0.0.1:${port}/ok`, baseOpts);
    assert.equal(ok.statusCode, 200);
    assert.deepEqual(JSON.parse(ok.body.toString("utf8")), { status: "ok" });

    await assert.rejects(
      () => safeFetchOfficial(`http://127.0.0.1:${port}/gzip-bomb`, baseOpts),
      (err: unknown) => err instanceof SafeFetchError && err.code === "UNSAFE_CONTENT_ENCODING",
    );

    await assert.rejects(
      () => safeFetchOfficial(`http://127.0.0.1:${port}/brotli-bomb`, baseOpts),
      (err: unknown) => err instanceof SafeFetchError && err.code === "UNSAFE_CONTENT_ENCODING",
    );
  });

  it("unpacks gzip only where the registry allows it, and never past the body cap (A6)", async () => {
    const base = { allowedHostnames: ["127.0.0.1"], allowInsecureLocalhostForTest: true, allowGzip: true, maxBytes: 10_000, dnsResolver: async () => [{ address: "127.0.0.1", family: 4 as const }] };
    const ok = await safeFetchOfficial(`http://127.0.0.1:${port}/zipped`, base);
    assert.equal(ok.body.toString("utf8"), "<DIV8/>");
    await assert.rejects(() => safeFetchOfficial(`http://127.0.0.1:${port}/zip-bomb`, base), (err: unknown) => err instanceof SafeFetchError && err.code === "RESPONSE_TOO_LARGE");
    await assert.rejects(() => safeFetchOfficial(`http://127.0.0.1:${port}/brotli-bomb`, base), (err: unknown) => err instanceof SafeFetchError && err.code === "UNSAFE_CONTENT_ENCODING");
    assert.deepEqual(["www.ecfr.gov", "www.irs.gov"].map((h) => documentLimits(`https://${h}/x`).allowGzip), [true, false]);
  });

  it("takes its limits from the source registry, which names every host exactly", () => {
    assert.throws(() => documentLimits("https://example.gov/x"), /not in the source registry/);
    assert.throws(() => documentLimits("https://fred.stlouisfed.org/x"), /not in the source registry/);
    assert.throws(() => documentLimits("http://www.bls.gov/x"), /must use https/);
    assert.throws(() => documentLimits("https://user:pass@www.bls.gov/x"), /must not carry credentials or a port/);
    assert.throws(() => documentLimits("https://www.bls.gov:8443/x"), /must not carry credentials or a port/);
    for (const s of SOURCES) {
      const { hostname, protocol } = new URL(s.url);
      assert.ok(protocol === "https:" && s.allowedHosts.includes(hostname) && s.allowedHosts.every((h) => /^[a-z0-9.-]+\.gov$/.test(h)), s.id);
      assert.ok(s.limits.maxBytes <= 5_000_000 && s.limits.timeoutMs <= 90_000 && s.maxAgeHours <= 60 * 24, s.id);
    }
  });

  it("posts JSON with a contact address, and never carries the body to another address", async () => {
    const base = { allowedHostnames: ["127.0.0.1"], allowInsecureLocalhostForTest: true, dnsResolver: async () => [{ address: "127.0.0.1", family: 4 as const }], jsonBody: '{"a":1}' };
    const sent = JSON.parse((await safeFetchOfficial(`http://127.0.0.1:${port}/echo`, base)).body.toString("utf8")) as Record<string, string>;
    assert.deepEqual([sent["method"], sent["type"], sent["body"]], ["POST", "application/json", '{"a":1}']);
    assert.match(sent["agent"]!, /\(\+https:\/\/latestbreaking\.com\/contact\)$/);
    await assert.rejects(() => safeFetchOfficial(`http://127.0.0.1:${port}/hop/1`, base), (err: unknown) => err instanceof SafeFetchError && err.code === "TOO_MANY_REDIRECTS");
  });

  it("enforces body cap, max 3 redirects, and re-validates every redirect target", async () => {
    const baseOpts = {
      allowedHostnames: ["127.0.0.1"],
      allowInsecureLocalhostForTest: true,
      dnsResolver: async () => [{ address: "127.0.0.1", family: 4 as const }],
    };

    await assert.rejects(
      () => safeFetchOfficial(`http://127.0.0.1:${port}/too-large`, { ...baseOpts, maxBytes: 1024 }),
      (err: unknown) => err instanceof SafeFetchError && err.code === "RESPONSE_TOO_LARGE",
    );

    const hop3 = await safeFetchOfficial(`http://127.0.0.1:${port}/hop/3`, baseOpts);
    assert.equal(hop3.body.toString("utf8"), "final-hop");
    assert.equal(hop3.redirectCount, 3);

    await assert.rejects(
      () => safeFetchOfficial(`http://127.0.0.1:${port}/hop/4`, baseOpts),
      (err: unknown) => err instanceof SafeFetchError && err.code === "TOO_MANY_REDIRECTS",
    );

    await assert.rejects(
      () => safeFetchOfficial(`http://127.0.0.1:${port}/redirect-evil`, baseOpts),
      (err: unknown) => err instanceof SafeFetchError && err.code === "HOSTNAME_NOT_ALLOWED",
    );
  });

  it("connects to the address it checked, not to a second DNS answer", async () => {
    // Only the injected resolver knows this name, so the request works only if the checked address is pinned.
    const res = await safeFetchOfficial(`http://official-data.invalid:${port}/ok`, {
      allowedHostnames: ["official-data.invalid"],
      allowInsecureLocalhostForTest: true,
      dnsResolver: async () => [{ address: "127.0.0.1", family: 4 }],
    });
    assert.equal(res.pinnedIp, "127.0.0.1");
    // One bad address among several is enough to refuse the host.
    await assert.rejects(
      () =>
        safeFetchOfficial("https://api.bls.gov/x", {
          allowedHostnames: ["api.bls.gov"],
          dnsResolver: async () => [{ address: "104.18.32.7", family: 4 }, { address: "10.0.0.5", family: 4 }],
        }),
      (err: unknown) => err instanceof SafeFetchError && err.code === "FORBIDDEN_IP",
    );
  });

  it("gives up on a silent server, and refuses http and credentials", async () => {
    await assert.rejects(() =>
      safeFetchOfficial(`http://127.0.0.1:${port}/never-answers`, {
        allowedHostnames: ["127.0.0.1"],
        allowInsecureLocalhostForTest: true,
        timeoutMs: 100,
        dnsResolver: async () => [{ address: "127.0.0.1", family: 4 }],
      }),
    );
    const allowedHostnames = ["api.bls.gov"];
    await assert.rejects(() => safeFetchOfficial("http://api.bls.gov/x", { allowedHostnames }), (e: unknown) => e instanceof SafeFetchError && e.code === "PROTOCOL_NOT_HTTPS");
    await assert.rejects(() => safeFetchOfficial("https://a:b@api.bls.gov/x", { allowedHostnames }), (e: unknown) => e instanceof SafeFetchError && e.code === "INVALID_URL");
  });
});
