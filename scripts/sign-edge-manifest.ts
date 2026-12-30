#!/usr/bin/env node
/**
 * Signs the edge manifest for one release with the CI manifest key (R3.10 / SIG-10), and puts it where the Worker reads it.
 *
 * This key can verify edge manifests only: the Worker checks kill-sheets and takedowns against the owner
 * key. A release that turns ads on for a page takes effect after the 10-minute delay.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EDGE_DEPLOYMENTS } from "../edge/worker/deployment.ts";
import type { BuildManifest } from "../packages/compiler/src/buildSite.ts";
import { EDGE_MANIFEST, sequenceFromControlObjectKey, type EdgeManifestPayload } from "../packages/contracts/src/controlPlane.ts";
import { parseUtcTimestamp, type UtcTimestamp } from "../packages/contracts/src/types.ts";
import type { SignedControlRecord } from "../packages/signing/src/controlRecord.ts";
import { readKeys } from "./deploy-edge.ts";
import { flagValue, requiredFlag, runCli, UsageError } from "./lib/cli.ts";
import { loadControlHistory, signNextControlRecord, writeControlRecord } from "./lib/controlHistory.ts";
import { bucketFromEnv, type Bucket } from "./lib/r2.ts";

export function edgeManifestPayload(manifest: BuildManifest): EdgeManifestPayload {
  return {
    builtAtUtc: manifest.builtAtUtc,
    adBootPath: manifest.adBootPath,
    adBootSriSha384: manifest.adBootSriSha384,
    calculatorFrames: manifest.calculatorFrames,
    pages: Object.fromEntries(
      manifest.pages.map((p) => [
        p.urlPath,
        {
          plane: p.plane,
          cohort: p.cohort,
          compositeHashSha256: p.compositeHashSha256,
          htmlSha256: p.htmlSha256,
          monetization: p.verificationStatus === "verified" && p.adSlotsEmitted > 0 ? "signed_ads" : "ad_free",
        },
      ]),
    ),
  };
}

interface ManifestKeys {
  readonly keyId: string;
  readonly publicKeyPem: string;
  readonly privateKeyPem: string;
}

/** Signs the next record of a local copy of the bucket and writes it there. */
function signInto(stateDir: string, manifest: BuildManifest, keys: ManifestKeys, nowUtc: UtcTimestamp, genesis: boolean) {
  const { publicKeyPem } = keys;
  const history = loadControlHistory({ kind: EDGE_MANIFEST, stateDir, publicKeyPem, nowUtc, genesis });
  const record = signNextControlRecord({ kind: EDGE_MANIFEST, history, payload: edgeManifestPayload(manifest), nowUtc, ...keys });
  return { key: writeControlRecord(stateDir, EDGE_MANIFEST, record), record };
}

/**
 * Reads every manifest record of the control bucket, signs the next one, and uploads it under a name that did not exist.
 * If another run was faster, nothing is written and this one fails.
 */
export async function publishEdgeManifest(params: {
  readonly bucket: Bucket;
  readonly manifest: BuildManifest;
  readonly keys: ManifestKeys;
  readonly nowUtc: UtcTimestamp;
}): Promise<SignedControlRecord<EdgeManifestPayload>> {
  const { bucket } = params;
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-control-"));
  try {
    const listed = await bucket.list(EDGE_MANIFEST.prefix);
    for (const { key } of listed) {
      if (sequenceFromControlObjectKey(EDGE_MANIFEST.prefix, key) === null) throw new Error(`Unexpected object ${key} in the control bucket`);
      const object = await bucket.get(key);
      if (object === null) throw new Error(`${key} disappeared while it was read`);
      fs.mkdirSync(path.dirname(path.join(stateDir, key)), { recursive: true });
      fs.writeFileSync(path.join(stateDir, key), object.bytes);
    }
    const { key, record } = signInto(stateDir, params.manifest, params.keys, params.nowUtc, listed.length === 0);
    const isNew = await bucket.put(key, new Uint8Array(fs.readFileSync(path.join(stateDir, key))), { contentType: "application/json; charset=utf-8", when: "absent" });
    if (!isNew) throw new Error(`${key} exists already: another run signed a manifest first. Run this again`);
    return record;
  } finally {
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
}

const USAGE = `Usage:
  node scripts/sign-edge-manifest.ts --env <staging|production>                    sign and upload to the control bucket
  node scripts/sign-edge-manifest.ts --state-dir <dir> --public-key-file <pem>     sign into a local copy of the bucket
Both take [--manifest dist/build-manifest.json] [--key-id <id>]. The second takes --genesis for the first record ever.

The private key comes from the RELEASE_MANIFEST_ED25519_PRIVATE_KEY environment variable. With --env, the public key
comes from trust/edge_pubkeys.json, and CLOUDFLARE_ACCOUNT_ID, CONTROL_R2_ACCESS_KEY_ID and CONTROL_R2_SECRET_ACCESS_KEY
must be set.`;

if (import.meta.main) {
  await runCli(USAGE, async (args) => {
    const privateKeyPem = process.env["RELEASE_MANIFEST_ED25519_PRIVATE_KEY"];
    if (!privateKeyPem) throw new UsageError("RELEASE_MANIFEST_ED25519_PRIVATE_KEY is not set");
    const nowUtc = parseUtcTimestamp(new Date().toISOString());
    const manifest = JSON.parse(fs.readFileSync(flagValue(args, "--manifest") ?? "dist/build-manifest.json", "utf8")) as BuildManifest;
    const keyId = flagValue(args, "--key-id") ?? "ci-manifest-1";
    const environment = flagValue(args, "--env");
    let record: SignedControlRecord<EdgeManifestPayload>;
    if (environment === undefined) {
      const publicKeyPem = fs.readFileSync(requiredFlag(args, "--public-key-file"), "utf8");
      const signed = signInto(requiredFlag(args, "--state-dir"), manifest, { keyId, publicKeyPem, privateKeyPem }, nowUtc, args.includes("--genesis"));
      console.log(signed.key);
      record = signed.record;
    } else {
      if (environment !== "staging" && environment !== "production") throw new UsageError(`Unknown environment '${environment}'`);
      const publicKeyPem = readKeys().releaseManifest;
      if (publicKeyPem === null) throw new Error("trust/edge_pubkeys.json lists no release_manifest_pubkeys, so the Worker could not verify a manifest");
      const bucket = bucketFromEnv(EDGE_DEPLOYMENTS[environment].controlBucket, "CONTROL_R2");
      record = await publishEdgeManifest({ bucket, manifest, keys: { keyId, publicKeyPem, privateKeyPem }, nowUtc });
    }
    console.error(`Edge manifest ${record.sequence} takes effect at ${record.notBefore}`);
  });
}
