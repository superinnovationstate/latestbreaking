#!/usr/bin/env node
/**
 * Editor CLI: signs one compiled page (R3.0 / R3.13 / SPEC_AMENDMENT A4 / SIG-02).
 *
 * Author, reviewer and editor are read from content/attributions.json and the owner-signed key registry,
 * never from the command line. A signature is written only after verifyPageSignature() accepts it.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { BuildManifest, BuildManifestPageEntry } from "../packages/compiler/src/buildSite.ts";
import { getAllStep0Pages } from "../packages/compiler/src/content/wave1Catalog.ts";
import {
  applyAttributions,
  loadAttributions,
  loadVerifiedKeyRegistry,
  parsePageSignatureEnvelope,
  urlPathToSignatureFilename,
} from "../packages/compiler/src/trustStore.ts";
import {
  parseUtcTimestamp,
  R3_0_PAGE_SIGN_PURPOSE,
  type PageSignatureEnvelope,
  type PageSourceDocument,
  type UtcTimestamp,
} from "../packages/contracts/src/types.ts";
import { buildPageSigningMessage, computeRawSha256Hex, type PageSigningFields } from "../packages/signing/canonical.ts";
import type { VerifiedKeyRegistry } from "../packages/signing/src/keyRegistry.ts";
import type { SshKeygenVerifyFn } from "../packages/signing/src/sshsig.ts";
import { preparePageSigningFields, signPageFieldsRfc8032, verifyPageSignature } from "../packages/signing/src/verify.ts";
import { flagValue, requiredFlag, runCli, UsageError } from "./lib/cli.ts";

export interface SignablePage {
  readonly page: PageSourceDocument;
  readonly entry: BuildManifestPageEntry;
  readonly renderedHtml: string;
}

/** Loads a compiled page and refuses anything stale, unfinished or not allowed to carry ads. */
export function loadSignablePage(params: {
  readonly buildManifest: BuildManifest;
  /** The build's folder, with html/ and assets/ in it. */
  readonly distDir: string;
  readonly pages: readonly PageSourceDocument[];
  readonly urlPath: string;
}): SignablePage {
  const entry = params.buildManifest.pages.find((p) => p.urlPath === params.urlPath);
  const page = params.pages.find((p) => p.urlPath === params.urlPath);
  if (!entry || !page) throw new Error(`'${params.urlPath}' is not in the build. Run pnpm run build:site first`);
  if (entry.plane !== "utility_reference" && entry.plane !== "editorial_dispatch") {
    throw new Error(`${params.urlPath} is on the '${entry.plane}' plane, which never carries ads`);
  }
  if (entry.missingPrerequisites.length > 0) {
    throw new Error(`${params.urlPath} is not ready to sign:\n  - ${entry.missingPrerequisites.join("\n  - ")}`);
  }
  const read = (file: string, sha256: string): Buffer => {
    const content = fs.readFileSync(path.join(params.distDir, file));
    if (computeRawSha256Hex(content) !== sha256) throw new Error(`${file} differs from build-manifest.json. Rebuild, then review and sign again`);
    return content;
  };
  const bytes = read(`html/${entry.htmlObjectKey}`, entry.htmlSha256);
  // The signature covers these too (R3.0), so what the editor tried out has to be what the manifest lists.
  for (const { path: urlPath, sha256 } of entry.sameOriginAssets) read(`${urlPath.endsWith(".html") ? "html" : "assets"}${urlPath}`, sha256);
  return { page, entry, renderedHtml: bytes.toString("utf8") };
}

export function preparePageSignature(
  signable: SignablePage,
  registry: VerifiedKeyRegistry,
  keyId: string,
  signedAt: UtcTimestamp,
): PageSigningFields {
  const { page, entry, renderedHtml } = signable;
  const key = registry.keys.find((k) => k.keyId === keyId);
  if (!key) throw new Error(`Key '${keyId}' is not in the key registry`);
  if (page.attribution.kind !== "named") throw new Error(`${entry.urlPath} has no named author and reviewer`);
  return preparePageSigningFields({
    urlPath: entry.urlPath,
    plane: entry.plane,
    cohort: entry.cohort,
    renderedHtml,
    sameOriginAssets: entry.sameOriginAssets,
    keyId,
    editorId: key.editorId,
    authorId: page.attribution.authorId,
    reviewerId: page.attribution.reviewerId,
    signedAt,
  });
}

/** Returns the envelope only if the real page verifier accepts it. */
export function acceptPageSignature(
  signable: SignablePage,
  registry: VerifiedKeyRegistry,
  envelope: PageSignatureEnvelope,
  nowUtc: UtcTimestamp,
  sshKeygenVerify?: SshKeygenVerifyFn,
): PageSignatureEnvelope {
  const { page, entry, renderedHtml } = signable;
  const outcome = verifyPageSignature({
    urlPath: entry.urlPath,
    plane: entry.plane,
    cohort: entry.cohort,
    sensitiveEvent: page.sensitiveEvent,
    attribution: page.attribution,
    renderedHtml,
    sameOriginAssets: entry.sameOriginAssets,
    envelope,
    keyRegistry: registry,
    nowUtc,
    ...(sshKeygenVerify ? { sshKeygenVerify } : {}),
  });
  if (outcome.status !== "verified") throw new Error(`Signature refused: ${outcome.reason}: ${outcome.detail}`);
  return envelope;
}

const USAGE = `Usage:
  node scripts/sign-page.ts --url <path> --key-id <id> --ssh-key <file>           sign with a FIDO key (PIN and touch)
  node scripts/sign-page.ts --url <path> --key-id <id> --private-key-file <pem>   sign with an Ed25519 key
  node scripts/sign-page.ts --url <path> --key-id <id> --prepare <dir>            write the message to sign elsewhere
  node scripts/sign-page.ts --url <path> --attach <dir>                           attach the signature made there

Run it from the repository root, after pnpm run build:site. Build again afterwards to add the ads.
In Git Bash, set MSYS_NO_PATHCONV=1 so paths such as /tools/a are not rewritten.`;

const FIELDS_FILE = "fields.json";
const MESSAGE_FILE = "message.bin";

function writePrepared(dir: string, fields: PageSigningFields): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, FIELDS_FILE), `${JSON.stringify(fields, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, MESSAGE_FILE), buildPageSigningMessage(fields));
  fs.rmSync(path.join(dir, `${MESSAGE_FILE}.sig`), { force: true });
}

function readAttached(dir: string): PageSignatureEnvelope {
  const fields: unknown = JSON.parse(fs.readFileSync(path.join(dir, FIELDS_FILE), "utf8"));
  if (typeof fields !== "object" || fields === null) throw new Error(`${FIELDS_FILE} is not a JSON object`);
  const signature = fs.readFileSync(path.join(dir, `${MESSAGE_FILE}.sig`), "utf8").replaceAll("\r\n", "\n");
  return parsePageSignatureEnvelope({ schemaVersion: 1, algorithm: "ed25519-sk-fido-up-uv", ...fields, signature });
}

if (import.meta.main) {
  await runCli(USAGE, (args) => {
    const repoRoot = process.cwd();
    const urlPath = requiredFlag(args, "--url");
    const nowUtc = parseUtcTimestamp(new Date().toISOString());
    const loaded = loadVerifiedKeyRegistry(path.join(repoRoot, "trust"), nowUtc);
    if (loaded.status !== "verified") throw new Error(`Key registry: ${loaded.detail}`);
    const { registry } = loaded;
    const signable = loadSignablePage({
      buildManifest: JSON.parse(fs.readFileSync(path.join(repoRoot, "dist", "build-manifest.json"), "utf8")) as BuildManifest,
      distDir: path.join(repoRoot, "dist"),
      pages: applyAttributions(getAllStep0Pages(), loadAttributions(repoRoot)),
      urlPath,
    });
    const save = (envelope: PageSignatureEnvelope): void => {
      const checkedAt = parseUtcTimestamp(new Date().toISOString());
      const file = path.join(repoRoot, "content", "signatures", urlPathToSignatureFilename(urlPath));
      fs.writeFileSync(file, `${JSON.stringify(acceptPageSignature(signable, registry, envelope, checkedAt), null, 2)}\n`);
      console.log(`Signed ${urlPath} -> ${file}`);
    };

    const attachDir = flagValue(args, "--attach");
    if (attachDir) {
      save(readAttached(attachDir));
      return;
    }
    const fields = preparePageSignature(signable, registry, requiredFlag(args, "--key-id"), nowUtc);
    const prepareDir = flagValue(args, "--prepare");
    const sshKey = flagValue(args, "--ssh-key");
    const pemFile = flagValue(args, "--private-key-file");
    if ([prepareDir, sshKey, pemFile].filter(Boolean).length !== 1) {
      throw new UsageError("Give exactly one of --ssh-key, --private-key-file, --prepare or --attach");
    }
    if (pemFile) {
      save(signPageFieldsRfc8032(fields, fs.readFileSync(pemFile, "utf8")));
      return;
    }
    if (prepareDir) {
      writePrepared(prepareDir, fields);
      console.log(`Sign it with: ssh-keygen -Y sign -f <key> -n ${R3_0_PAGE_SIGN_PURPOSE} ${path.join(prepareDir, MESSAGE_FILE)}`);
      console.log(`Then run: node scripts/sign-page.ts --url ${urlPath} --attach ${prepareDir}`);
      return;
    }
    const workDir = fs.mkdtempSync(path.join(repoRoot, "dist", "sign-"));
    try {
      writePrepared(workDir, fields);
      const signed = spawnSync(
        "ssh-keygen",
        ["-Y", "sign", "-f", sshKey!, "-n", R3_0_PAGE_SIGN_PURPOSE, path.join(workDir, MESSAGE_FILE)],
        { stdio: "inherit" },
      );
      if (signed.status !== 0) throw new Error("ssh-keygen did not produce a signature");
      save(readAttached(workDir));
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });
}
