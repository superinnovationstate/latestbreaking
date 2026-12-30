import path from "node:path";
import { parseUtcTimestamp } from "../../contracts/src/index.ts";
import { buildSite } from "./buildSite.ts";
import { getAllStep0Pages } from "./content/wave1Catalog.ts";
import { loadTakedowns } from "./takedowns.ts";
import { applyAttributions, loadAttributions, loadPageSignaturesFromDir, loadVerifiedKeyRegistry } from "./trustStore.ts";

const repoRoot = process.cwd();
const nowUtc = parseUtcTimestamp(new Date().toISOString());
const registry = loadVerifiedKeyRegistry(path.join(repoRoot, "trust"), nowUtc);
const indexNowKey = process.env["INDEXNOW_API_KEY"];
const commit = process.env["SOURCE_COMMIT"];
const outDir = process.env["LB_OUT_DIR"];

const res = await buildSite({
  repoRoot,
  nowUtc,
  pages: applyAttributions(getAllStep0Pages(), loadAttributions(repoRoot)),
  signaturesByUrlPath: loadPageSignaturesFromDir(path.join(repoRoot, "content", "signatures")),
  keyRegistry: registry.status === "verified" ? registry.registry : null,
  removedPaths: loadTakedowns().map((t) => t.path),
  ...(outDir ? { outDir } : {}),
  ...(indexNowKey ? { indexNowKey } : {}),
  ...(commit ? { commit } : {}),
});

if (registry.status !== "verified") {
  console.log(`No page can carry ads: ${registry.detail}`);
}
const maxBrotli = Math.max(...res.compiledPages.map((p) => p.brotliBytes));
const signed = res.compiledPages.filter((p) => p.verification.status === "verified").length;
const blocked = res.compiledPages.filter((p) => p.missingPrerequisites.length > 0).length;
console.log(
  `Built ${res.compiledPages.length} pages (${signed} signed, ${blocked} not ready to sign) -> ${res.outDir} | ad-boot=${res.adBoot.rawBytes}B raw (${res.adBoot.brotliBytes}B br) | max page=${maxBrotli}B br`,
);
