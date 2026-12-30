/** The npm package of the calculator library, installed and used the way a stranger would. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { buildFederalMath } from "../../scripts/build-federal-math.ts";

const NAME = "@latestbreaking/us-federal-math";

describe("us-federal-math as an npm package", () => {
  let project: string;
  let installed: string;
  before(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), "lb-npm-"));
    installed = buildFederalMath(process.cwd(), path.join(project, "node_modules", NAME));
    fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ type: "module" }));
  });
  after(() => fs.rmSync(project, { recursive: true, force: true }));
  const files = (): readonly string[] => fs.readdirSync(installed, { recursive: true, encoding: "utf8" }).map((f) => f.replaceAll("\\", "/"));

  it("holds JavaScript, declarations, the license and the manual, and nothing else", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(installed, "package.json"), "utf8")) as Readonly<Record<string, unknown>>;
    assert.deepEqual([manifest["name"], manifest["license"], manifest["type"], manifest["private"]], [NAME, "MIT", "module", undefined]);
    assert.match(String(manifest["version"]), /^\d+\.\d+\.\d+$/);
    assert.ok(!Object.keys(manifest).some((key) => /dependencies$|^scripts$/i.test(key)));
    const code = files().filter((f) => /^dist\/.*\.[a-z]+$/.test(f));
    assert.ok(code.length > 80 && code.every((f) => /\.(?:js|d\.ts)$/.test(f)), code.join());
    assert.deepEqual(files().filter((f) => !f.startsWith("dist")).sort(), ["LICENSE", "README.md", "package.json"]);
    assert.match(fs.readFileSync(path.join(installed, "LICENSE"), "utf8"), /^MIT License/);
    // The source holds TypeScript, which Node refuses to run from node_modules.
    assert.equal((JSON.parse(fs.readFileSync("packages/federal-math/package.json", "utf8")) as Readonly<Record<string, unknown>>)["private"], true);
  });

  it("runs the example of its manual, with the results the manual shows", () => {
    const [, example] = /```js\n([^]*?)```/.exec(fs.readFileSync(path.join(installed, "README.md"), "utf8"))!;
    const promised = [...example!.matchAll(/console\.log\(.*\); \/\/ (.*)/g)].map((m) => m[1]!);
    assert.ok(promised.length >= 4);
    fs.writeFileSync(path.join(project, "example.js"), example!);
    const run = spawnSync(process.execPath, ["example.js"], { cwd: project, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(run.stdout.trim().split(/\r?\n/), promised);
  });

  it("exports the same names as the source, and gives a strict project types that hold", async () => {
    const source = Object.keys(await import("../../packages/federal-math/src/index.ts")).sort();
    fs.writeFileSync(path.join(project, "names.js"), `import * as math from "${NAME}";\nconsole.log(JSON.stringify(Object.keys(math).sort()));\n`);
    assert.deepEqual(JSON.parse(spawnSync(process.execPath, ["names.js"], { cwd: project, encoding: "utf8" }).stdout), source);

    const check = (code: string) => {
      fs.writeFileSync(path.join(project, "use.ts"), `import { calculateFederalIncomeTax } from "${NAME}";\n${code}\n`);
      fs.writeFileSync(path.join(project, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, module: "NodeNext", target: "ES2023", lib: ["ES2023"], types: [], skipLibCheck: false }, files: ["use.ts"] }));
      return spawnSync(process.execPath, [path.resolve("node_modules/typescript/bin/tsc"), "-p", project], { encoding: "utf8" });
    };
    const input = `{ year: 2026, filingStatus: "single", grossIncome: 1, deductionMode: "standard" }`;
    const good = check(`export const tax: number = calculateFederalIncomeTax(${input}).federalTax;`);
    assert.equal(good.status, 0, good.stdout);
    assert.match(check(`export const tax: string = calculateFederalIncomeTax(${input}).federalTax;`).stdout, /TS2322/);
  });

  it("ships zero .ts imports, node: imports, or local path leaks, and covers all 30 Wave 1 + Wave 2 modules", () => {
    const distCode = files().filter((f) => f.startsWith("dist/") && /\.(?:js|d\.ts)$/.test(f));
    const moduleFiles = distCode.filter((f) => /^dist\/src\/[^/]+\.js$/.test(f) && !f.endsWith("/index.js") && !f.endsWith("/common.js"));
    assert.equal(moduleFiles.length, 30, `expected 30 Wave 1+2 modules, found ${moduleFiles.length}`);
    for (const rel of distCode) {
      const text = fs.readFileSync(path.join(installed, rel), "utf8");
      assert.ok(!/(?:\bfrom\s+|\bimport\s*\()(["'])(?:\.[^"']+\.ts|node:[^"']+)\1/.test(text), `forbidden import in ${rel}`);
      assert.ok(!/[A-Za-z]:\\Users\\|\/Users\/|\/home\//.test(text), `local filesystem path leak in ${rel}`);
    }
  });
});
