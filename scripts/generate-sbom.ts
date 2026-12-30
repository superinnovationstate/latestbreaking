#!/usr/bin/env node
/**
 * Writes a CycloneDX 1.6 SBOM of the release's build inputs from pnpm-lock.yaml (SUP-04).
 *
 * The lockfile lists every package on every platform with its integrity hash, so the result does not depend
 * on the machine. No npm package ships to readers (SIG-08), so every component has the scope "excluded".
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { requiredFlag, runCli } from "./lib/cli.ts";

interface Component {
  readonly type: "library";
  readonly "bom-ref": string;
  readonly group?: string;
  readonly name: string;
  readonly version: string;
  readonly purl: string;
  readonly scope: "excluded";
  readonly hashes: readonly [{ readonly alg: "SHA-512"; readonly content: string }];
}

const ENTRY_RE = /^ {2}'?((?:@[^/@\s]+\/)?[^@\s']+)@([^\s':]+)'?:\n {4}resolution: \{integrity: sha512-([A-Za-z0-9+/=]+)\}/gm;

export function componentsFromLockfile(lockfile: string): readonly Component[] {
  const section = /^packages:\n([\s\S]*?)^(?=\S)/m.exec(lockfile.replaceAll("\r\n", "\n"))?.[1];
  if (section === undefined) throw new Error("pnpm-lock.yaml has no packages section");
  const components = [...section.matchAll(ENTRY_RE)].map(([, fullName, version, integrity]): Component => {
    const slash = fullName!.indexOf("/");
    const purl = `pkg:npm/${fullName!.replace("@", "%40")}@${version!}`;
    return {
      type: "library",
      "bom-ref": purl,
      ...(slash > 0 ? { group: fullName!.slice(0, slash) } : {}),
      name: fullName!.slice(slash + 1),
      version: version!,
      purl,
      scope: "excluded",
      hashes: [{ alg: "SHA-512", content: Buffer.from(integrity!, "base64").toString("hex") }],
    };
  });
  // An entry this parser does not understand must not go missing without a word.
  const listed = (section.match(/^ {2}\S/gm) ?? []).length;
  if (components.length === 0 || components.length !== listed) {
    throw new Error(`Read ${components.length} of ${listed} packages in pnpm-lock.yaml`);
  }
  return components;
}

export function buildSbom(params: {
  readonly lockfile: string;
  readonly name: string;
  readonly version: string;
  readonly timestamp: string;
  readonly serialNumber: string;
}) {
  const root = `pkg:generic/${params.name}@${params.version}`;
  const components = componentsFromLockfile(params.lockfile);
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.6",
    serialNumber: params.serialNumber,
    version: 1,
    metadata: {
      timestamp: params.timestamp,
      component: { type: "application", "bom-ref": root, name: params.name, version: params.version },
    },
    components,
  };
}

if (import.meta.main) {
  await runCli("Usage: node scripts/generate-sbom.ts --out <file>", (args) => {
    const out = requiredFlag(args, "--out");
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8")) as { readonly name: string; readonly version: string };
    const sbom = buildSbom({
      lockfile: fs.readFileSync("pnpm-lock.yaml", "utf8"),
      name: pkg.name,
      version: pkg.version,
      timestamp: new Date().toISOString(),
      serialNumber: `urn:uuid:${randomUUID()}`,
    });
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, `${JSON.stringify(sbom, null, 2)}\n`);
    console.log(`SBOM with ${sbom.components.length} components -> ${out}`);
  });
}
