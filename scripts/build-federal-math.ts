#!/usr/bin/env node
/**
 * Makes the npm package of the calculator library (Master Plan Part II, fork 7) in build/us-federal-math.
 *
 * Node refuses to run TypeScript inside node_modules, so the package holds JavaScript with type declarations. The source
 * package is private, which keeps `npm publish` from shipping it by mistake. Publishing is a step of the owner's:
 * `npm publish ./build/us-federal-math`.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { runCli } from "./lib/cli.ts";

export function buildFederalMath(repoRoot: string, outDir = path.join(repoRoot, "build", "us-federal-math")): string {
  const source = path.join(repoRoot, "packages", "federal-math");
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const configFile = path.join(outDir, "tsconfig.json");
  const compilerOptions = {
    noEmit: false,
    declaration: true,
    rewriteRelativeImportExtensions: true,
    target: "ES2023",
    lib: ["ES2023"],
    types: [],
    rootDir: source,
    outDir: path.join(outDir, "dist"),
  };
  fs.writeFileSync(configFile, JSON.stringify({ extends: path.join(repoRoot, "tsconfig.base.json"), compilerOptions, files: [path.join(source, "src", "index.ts")] }));
  const tsc = path.join(path.dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin", "tsc");
  const compiled = spawnSync(process.execPath, [tsc, "-p", configFile], { encoding: "utf8" });
  if (compiled.status !== 0) throw new Error(`tsc failed:\n${compiled.stdout}${compiled.stderr}`);
  fs.rmSync(configFile);
  // tsc rewrites the import names in the JavaScript and leaves them in the declarations.
  const dist = path.join(outDir, "dist");
  const distFiles = fs.readdirSync(dist, { recursive: true, encoding: "utf8" });
  for (const name of distFiles.filter((f) => f.endsWith(".d.ts"))) {
    const file = path.join(dist, name);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/(\bfrom |\bimport\()(["'])(\.[^"']+)\.ts\2/g, "$1$2$3.js$2"));
  }
  for (const name of distFiles.filter((f) => f.endsWith(".js") || f.endsWith(".d.ts"))) {
    const body = fs.readFileSync(path.join(dist, name), "utf8");
    if (/(?:\bfrom\s+|\bimport\s*\()(["'])(?:\.[^"']+\.ts|node:[^"']+)\1/.test(body)) {
      throw new Error(`Published package artifact '${name}' contains forbidden .ts or node: import`);
    }
  }

  const { private: _private, exports: _exports, ...manifest } = JSON.parse(fs.readFileSync(path.join(source, "package.json"), "utf8")) as Readonly<Record<string, unknown>>;
  const published = {
    ...manifest,
    sideEffects: false,
    engines: { node: ">=20" },
    exports: { ".": { types: "./dist/src/index.d.ts", default: "./dist/src/index.js" } },
    files: ["dist"],
    publishConfig: { access: "public" },
  };
  fs.writeFileSync(path.join(outDir, "package.json"), `${JSON.stringify(published, null, 2)}\n`);
  for (const name of ["README.md", "LICENSE"]) fs.copyFileSync(path.join(source, name), path.join(outDir, name));
  return outDir;
}

if (import.meta.main) {
  await runCli("Usage: node scripts/build-federal-math.ts", () => console.log(`Built the npm package in ${buildFederalMath(process.cwd())}`));
}
