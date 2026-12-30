/**
 * Mutation runner (TEST-02 / T-62). Each mutant is a small sabotage of shipped source. It is applied to a
 * temporary copy of the repository, and the tests that should notice it run there. A do-nothing control must
 * survive first, so a broken harness cannot look like success.
 *
 *   node gates/mutants/run-mutants.ts [id…]     the hand-written mutants in mutants.json
 *   node gates/mutants/run-mutants.ts --sweep   every operator and number in the calculator library
 *   --part 2/4                                  every fourth mutant, starting with the second (for CI)
 *
 * The first mode fails if a mutant survives, does not apply cleanly, or dies of a syntax or import error, which
 * would prove nothing. The sweep fails if a mutant survives without a reason in sweep-accepted.json, or if a
 * reason there no longer belongs to a survivor.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sameMutant, sweepMutants, type AcceptedSurvivor, type SweepMutant } from "./sweep.ts";

interface Mutant {
  readonly id: string;
  /** Gate from gates/registry.yaml, or the area for code no gate covers. */
  readonly gate: string;
  readonly breaks: string;
  readonly file: string;
  /** Exact source text. It must occur exactly once in the file. */
  readonly find: string;
  readonly replace: string;
  readonly tests: readonly string[];
}

type Outcome = "killed" | "survived" | "invalid";

/** One change to one file, and the tests that should fail because of it. */
interface Attempt {
  readonly file: string;
  readonly edit: (source: string) => string;
  readonly tests: readonly string[];
}

const ROOT = process.cwd();
const TEST_TIMEOUT_MS = 300_000;
const COPIED = [
  ".gitignore",
  ".npmrc",
  ".nvmrc",
  "CODEOWNERS",
  "SPEC_AMENDMENT_2026-12-20.md",
  "SPEC_AMENDMENT_2026-12-23.md",
  "SPEC_AMENDMENT_2026-12-24.md",
  "SPEC_AMENDMENT_2026-12-24-NEWSROOM.md",
  "engineering-rules",
  "package.json",
  "pnpm-lock.yaml",
  "tsconfig.base.json",
  "packages",
  "edge",
  "scripts",
  "tests",
  "gates",
  "trust",
  "content",
  "newsroom",
  "ops",
  "step0",
  ".github",
];
const SKIPPED_DIRS = new Set(["node_modules", ".venv", "__pycache__"]);
/** Failures of the mutant itself, not of the behaviour it breaks. */
const BROKEN_MUTANT_RE =
  /SyntaxError|ReferenceError|ERR_INVALID_TYPESCRIPT_SYNTAX|ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX|ERR_MODULE_NOT_FOUND|does not provide an export named|Build failed with \d+ error/;

const SWEPT_DIR = "packages/federal-math/src";
const SWEEP_TESTS = [
  "tests/unit/calculator-oracles.spec.ts",
  "tests/unit/library-guards.spec.ts",
  "packages/federal-math/tests/federal-math.spec.ts",
  "packages/federal-math/tests/federal-math-wave2.spec.ts",
  "packages/federal-math/tests/official-totals.spec.ts",
];

function readJson(file: string): unknown {
  const text = fs.readFileSync(path.join(ROOT, file), "utf8");
  // registry.yaml is JSON with "#" comment lines.
  return JSON.parse(text.replace(/^\s*#.*$/gm, ""));
}

function loadMutants(): readonly Mutant[] {
  const { mutants } = readJson("gates/mutants/mutants.json") as { readonly mutants: readonly Mutant[] };
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const m of mutants) {
    if (ids.has(m.id)) problems.push(`${m.id}: duplicate id`);
    ids.add(m.id);
    const occurrences = fs.readFileSync(path.join(ROOT, m.file), "utf8").split(m.find).length - 1;
    if (occurrences !== 1) problems.push(`${m.id}: 'find' occurs ${occurrences} times in ${m.file}, expected once`);
    if (m.find === m.replace) problems.push(`${m.id}: changes nothing`);
    if (m.tests.length === 0) problems.push(`${m.id}: names no test`);
    for (const t of m.tests) if (!fs.existsSync(path.join(ROOT, t))) problems.push(`${m.id}: missing test ${t}`);
  }
  const registry = readJson("gates/registry.yaml") as {
    readonly gates: ReadonlyArray<{ readonly id: string; readonly status: string; readonly mutants_required: boolean; readonly test_path: string }>;
  };
  for (const gate of registry.gates.filter((g) => g.status === "active" && g.mutants_required)) {
    // The gate's own test has to do the killing, or the gate itself could be empty.
    if (!mutants.some((m) => m.gate === gate.id && m.tests.length === 1 && m.tests[0] === gate.test_path)) {
      problems.push(`${gate.id}: no mutant that only ${gate.test_path} can kill`);
    }
  }
  if (problems.length > 0) throw new Error(`mutants.json is not usable:\n  ${problems.join("\n  ")}`);
  return mutants;
}

function createWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-mutants-"));
  for (const entry of COPIED) {
    fs.cpSync(path.join(ROOT, entry), path.join(dir, entry), {
      recursive: true,
      filter: (source) => !SKIPPED_DIRS.has(path.basename(source)),
    });
  }
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(dir, "node_modules"), "junction");
  return dir;
}

/** Deletes a workspace. The node_modules link goes first, so the real folder can never be emptied through it. */
function removeWorkspace(dir: string): void {
  fs.rmSync(path.join(dir, "node_modules"), { force: true });
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

function runTests(dir: string, tests: readonly string[]): Promise<{ readonly passed: boolean; readonly output: string }> {
  return new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { ...process.env, UV_PROJECT_ENVIRONMENT: path.join(ROOT, "step0", ".venv") };
    // Set by an outer `node --test`; it would change how the inner run reports.
    delete env["NODE_TEST_CONTEXT"];
    const child = spawn(process.execPath, ["--test", ...tests], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"], timeout: TEST_TIMEOUT_MS });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString("utf8")));
    child.on("error", reject);
    child.on("close", (code) => resolve({ passed: code === 0, output }));
  });
}

async function attempt(dir: string, { file, edit, tests }: Attempt): Promise<{ readonly outcome: Outcome; readonly output: string }> {
  const target = path.join(dir, file);
  const original = fs.readFileSync(target, "utf8");
  fs.writeFileSync(target, edit(original));
  try {
    const { passed, output } = await runTests(dir, tests);
    if (passed) return { outcome: "survived", output };
    return { outcome: BROKEN_MUTANT_RE.test(output) ? "invalid" : "killed", output };
  } finally {
    fs.writeFileSync(target, original);
  }
}

/** Checks the harness, then tries every item in parallel workspaces. */
async function runAll<T>(
  items: readonly T[],
  toAttempt: (item: T) => Attempt,
  report: (item: T, outcome: Outcome, output: string) => void,
): Promise<void> {
  const workspaces: string[] = [];
  try {
    const first = createWorkspace();
    workspaces.push(first);
    const sample = items[0];
    if (sample === undefined) throw new Error("No mutant selected");
    const allTests = [...new Set(items.flatMap((item) => toAttempt(item).tests))];
    const baseline = await runTests(first, allTests);
    if (!baseline.passed) throw new Error(`The unmodified copy fails its tests, so no result would mean anything:\n${baseline.output}`);
    const control = await attempt(first, { ...toAttempt(sample), edit: (source) => `${source}\n// Control: this comment changes nothing.\n` });
    if (control.outcome !== "survived") throw new Error(`The do-nothing control was ${control.outcome}:\n${control.output}`);
    console.log(`Baseline green on ${allTests.length} test files; the do-nothing control survived.`);

    while (workspaces.length < Math.min(8, items.length, Math.max(1, Math.floor(os.availableParallelism() / 2)))) {
      workspaces.push(createWorkspace());
    }
    const queue = [...items];
    await Promise.all(
      workspaces.map(async (dir) => {
        for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
          const { outcome, output } = await attempt(dir, toAttempt(item));
          report(item, outcome, output);
        }
      }),
    );
  } finally {
    for (const dir of workspaces) removeWorkspace(dir);
  }
}

async function runHandWritten(mutants: readonly Mutant[]): Promise<void> {
  const failures: string[] = [];
  await runAll(
    mutants,
    (m) => ({ file: m.file, tests: m.tests, edit: (source) => source.replace(m.find, () => m.replace) }),
    (m, outcome, output) => {
      console.log(`${outcome.padEnd(8)} ${m.id.padEnd(12)} ${m.breaks}`);
      if (outcome === "killed") return;
      failures.push(`${outcome.toUpperCase()} ${m.id} (${m.file}): ${m.breaks}`);
      if (outcome === "invalid") failures.push(BROKEN_MUTANT_RE.exec(output)?.[0] ?? "");
    },
  );
  if (failures.length > 0) throw new Error(failures.join("\n"));
  console.log(`\n${mutants.length} mutants, all killed. 0 survived, 0 invalid.`);
}

async function runSweep(inPart: <T>(items: readonly T[]) => readonly T[]): Promise<void> {
  const files = fs.readdirSync(path.join(ROOT, SWEPT_DIR)).filter((name) => name.endsWith(".ts") && name !== "index.ts");
  const all = files.flatMap((name) => sweepMutants(`${SWEPT_DIR}/${name}`, fs.readFileSync(path.join(ROOT, SWEPT_DIR, name), "utf8")));
  const { accepted } = readJson("gates/mutants/sweep-accepted.json") as { readonly accepted: readonly AcceptedSurvivor[] };
  const describe = (m: Pick<SweepMutant, "file" | "code" | "change" | "nth">): string => `${m.file} [${m.change} #${m.nth}] ${m.code}`;
  const failures = accepted
    .filter((entry) => entry.reason.length < 20 || all.filter((m) => sameMutant(m, entry)).length !== 1)
    .map((entry) => `STALE     ${describe(entry)}: the entry must name one mutant and give a reason`);

  const mutants = inPart(all);
  let killed = 0;
  let explained = 0;
  await runAll(
    mutants,
    (m) => ({ file: m.file, tests: SWEEP_TESTS, edit: (source) => source.slice(0, m.start) + m.replacement + source.slice(m.end) }),
    (m, outcome) => {
      const known = accepted.some((entry) => sameMutant(m, entry));
      if (outcome === "survived" && known) explained++;
      else if (outcome === "survived") failures.push(`SURVIVED  ${describe(m)} (line ${m.line})`);
      else if (known) failures.push(`STALE     ${describe(m)}: the tests catch it now, so remove its entry`);
      else if (outcome === "invalid") failures.push(`INVALID   ${describe(m)} (line ${m.line})`);
      else killed++;
    },
  );
  if (failures.length > 0) throw new Error(`${failures.sort().join("\n")}\n${failures.length} problems in ${mutants.length} mutants.`);
  console.log(`${mutants.length} generated mutants: ${killed} killed, ${explained} harmless with a recorded reason, 0 unexplained.`);
}

const args = process.argv.slice(2);
const partAt = args.indexOf("--part");
const [, part, parts] = /^([0-9]+)\/([0-9]+)$/.exec(partAt < 0 ? "1/1" : (args[partAt + 1] ?? "")) ?? [];
const ids = args.filter((arg, i) => !arg.startsWith("--") && (partAt < 0 || i !== partAt + 1));
try {
  const [k, n] = [Number(part), Number(parts)];
  if (!(k >= 1 && k <= n)) throw new Error("--part takes k/n, such as 2/4");
  const inPart = <T>(items: readonly T[]): readonly T[] => items.filter((_, i) => i % n === k - 1);
  if (args.includes("--sweep")) await runSweep(inPart);
  else await runHandWritten(inPart(loadMutants().filter((m) => ids.length === 0 || ids.includes(m.id))));
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
