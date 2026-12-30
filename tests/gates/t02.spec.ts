import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ALL_UTILITY_PAGES, buildSite, compilePage, type BuildSiteResult } from "../../packages/compiler/src/index.ts";
import { parseUtcTimestamp } from "../../packages/contracts/src/index.ts";

const ROOT = process.cwd();
const NOW = parseUtcTimestamp("2026-12-21T10:00:00Z");

function filesUnder(dir: string, extension: RegExp): string[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && extension.test(e.name) && !e.parentPath.includes("node_modules"))
    .map((e) => path.join(e.parentPath, e.name));
}

const SOURCE_FILES = ["packages", "edge", "scripts"].flatMap((d) => filesUnder(path.join(ROOT, d), /\.(?:ts|mjs|js)$/));

describe("Gate T-02 — no raw HTML sinks, one hasher, approved script hosts (SEC-01 / SEC-04 / SUP-07 / SIG-01)", () => {
  let out: string;
  let site: BuildSiteResult;
  before(async () => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), "lb-t02-"));
    site = await buildSite({ repoRoot: ROOT, outDir: out });
  });
  after(() => fs.rmSync(out, { recursive: true, force: true }));

  it("uses no HTML sink and no dynamic code in shipped source", () => {
    assert.ok(SOURCE_FILES.length > 80, `only ${SOURCE_FILES.length} files scanned`);
    const forbidden = [
      /\.(?:innerHTML|outerHTML)\s*\+?=/,
      /\.insertAdjacentHTML\s*\(/,
      /dangerouslySetInnerHTML/,
      /document\.write(?:ln)?\s*\(/,
      /\beval\s*\(/,
      /\bnew\s+Function\s*\(/,
    ];
    for (const file of SOURCE_FILES) {
      const text = fs.readFileSync(file, "utf8");
      for (const re of forbidden) assert.ok(!re.test(text), `${re} in ${path.relative(ROOT, file)}`);
    }
  });

  it("hashes with node:crypto in packages/signing/canonical.ts only (SIG-01)", () => {
    const everywhere = [...SOURCE_FILES, ...["tests", "gates"].flatMap((d) => filesUnder(path.join(ROOT, d), /\.(?:ts|mjs|js)$/))];
    const hashers = everywhere.filter((f) => /\bcreateHash\s*\(|\bcrypto\.hash\s*\(/.test(fs.readFileSync(f, "utf8")));
    assert.deepEqual(hashers.map((f) => path.relative(ROOT, f).replaceAll("\\", "/")), ["packages/signing/canonical.ts"]);
  });

  it("escapes markup in every plain-text field", () => {
    const attack = `<script>steal()</script>"onload='x'`;
    const page = ALL_UTILITY_PAGES[0]!;
    const { html } = compilePage({
      page: {
        ...page,
        title: attack,
        metaDescription: attack,
        leadSummary: attack,
        agency: attack,
        sources: [],
        blocks: [
          { kind: "heading", level: 2, id: attack, text: attack },
          { kind: "paragraph", text: attack },
          { kind: "table", caption: attack, headers: [attack], rows: [[attack]], footnote: attack },
          { kind: "list", ordered: false, items: [attack] },
          { kind: "link_list", ordered: false, items: [{ href: "/about", label: attack, note: attack }] },
          { kind: "formula", label: attack, expression: attack, notes: attack },
          { kind: "callout", title: attack, body: attack },
          { kind: "quote", text: attack, speaker: attack, role: attack, sourceUrl: `https://www.bls.gov/x?q=${attack}` },
        ],
      },
      sameOriginAssets: [],
      nowUtc: NOW,
    });
    assert.ok(!html.includes("<script>steal()"));
    // JSON-LD escapes quotes the JSON way, so attributes are checked without it.
    const markup = html.replace(/<script type="application\/ld\+json">.*?<\/script>/s, "");
    assert.ok(!markup.includes(`"onload=`), "a quote closes an attribute");
    assert.ok(html.includes("&lt;script&gt;steal()&lt;/script&gt;"));
  });

  it("refuses internal links that leave the site", () => {
    const page = ALL_UTILITY_PAGES[0]!;
    for (const href of ["javascript:alert(1)", "https://evil.example/", "//evil.example/", "/a?b=c"]) {
      assert.throws(
        () => compilePage({ page: { ...page, blocks: [{ kind: "link_list", ordered: false, items: [{ href, label: "x" }] }] }, sameOriginAssets: [], nowUtc: NOW }),
        /root-relative path/,
        href,
      );
    }
  });

  it("builds pages whose only script is JSON-LD, and frames that load one local module", () => {
    const pages = filesUnder(site.htmlDir, /\.html$/);
    assert.ok(pages.length >= 74, `only ${pages.length} HTML files`);
    for (const file of pages) {
      const html = fs.readFileSync(file, "utf8");
      const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)].map((m) => m[1]!.trim());
      if (file.endsWith("frame.html")) {
        assert.equal(scripts.length, 1, file);
        assert.match(scripts[0]!, /^type="module" src="\.\/calc\.[0-9a-f]{8}\.js" integrity="sha384-[A-Za-z0-9+/=]+" crossorigin="anonymous"$/);
      } else {
        assert.deepEqual(scripts, ['type="application/ld+json"'], file);
      }
    }
  });

  it("has no framework, CMS, database or cache server in a manifest, the lockfile or an import (SIG-08 / A2)", () => {
    for (const name of ["next.config.js", "next.config.mjs", "next.config.ts"]) assert.ok(!fs.existsSync(path.join(ROOT, name)));
    const banned = /^(?:next|react|react-dom|preact|vue|svelte|astro|express|fastify|pg|postgres|redis|ioredis|iovalkey|pgbouncer|@(?:next|strapi|redis|valkey)\/.+)$/;
    const manifests = ["package.json", ...filesUnder(path.join(ROOT, "packages"), /^package\.json$/), ...filesUnder(path.join(ROOT, "edge"), /^package\.json$/)];
    assert.ok(manifests.length >= 10, `only ${manifests.length} manifests`);
    const declared = manifests.flatMap((file) => {
      const manifest = JSON.parse(fs.readFileSync(path.resolve(ROOT, file), "utf8")) as Readonly<Record<string, object | undefined>>;
      return ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].flatMap((kind) => Object.keys(manifest[kind] ?? {}));
    });
    const locked = [...fs.readFileSync(path.join(ROOT, "pnpm-lock.yaml"), "utf8").matchAll(/^  '?((?:@[^/\s]+\/)?[^@\s'/]+)@[^:]+:/gm)].map((m) => m[1]!);
    assert.ok(locked.includes("esbuild") && locked.includes("undici"), "the lockfile is read");
    const imported = SOURCE_FILES.flatMap((file) => [...fs.readFileSync(file, "utf8").matchAll(/(?:\bfrom|\bimport|\bimport\(|\brequire\()\s*["']((?:@[^/"']+\/)?[^./"'][^/"']*)/g)].map((m) => m[1]!));
    assert.ok(imported.includes("esbuild"), "imports are read");
    assert.deepEqual([...declared, ...locked, ...imported].filter((name) => banned.test(name)), []);
  });

  it("keeps the Zone 2 static press strictly offline with zero network imports or fetch calls (F15/F16)", () => {
    const zone2Files = ["compiler", "calculators", "ad-boot", "signing"].flatMap((pkg) =>
      filesUnder(path.join(ROOT, "packages", pkg, "src"), /\.(?:ts|mjs|js)$/),
    );
    zone2Files.push(path.join(ROOT, "packages", "signing", "canonical.ts"));
    assert.ok(zone2Files.length >= 40, `only ${zone2Files.length} Zone 2 source files scanned`);
    const networkRe = /\b(?:undici|node:(?:http|http2|https|net|tls|dns|dgram))\b|\bfetch\s*\(/;
    for (const file of zone2Files) {
      assert.ok(!networkRe.test(fs.readFileSync(file, "utf8")), `Zone 2 network call/import in ${path.relative(ROOT, file)}`);
    }
  });
});
