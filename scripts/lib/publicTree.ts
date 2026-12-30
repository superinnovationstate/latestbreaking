/**
 * The repository is public (SPEC_AMENDMENT_2026-12-24-NEWSROOM D6). Planning, audit and debate files stay on the owner's disk
 * and out of Git. .gitignore keeps them out, and this check notices when that fails: a forced add, a new file name,
 * or a path of a personal computer inside a file.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const PRIVATE_PATHS: readonly RegExp[] = [
  /^(?:archive|artifacts|audit-[^/]*)\//,
  /^p\.html$/,
  /^(?:AUDIT|FINAL|AD_PLACEMENT)_[^/]*\.md$/,
  /^engineering-rules\/(?:PLAN_REVIEW|SOURCES)\.md$/,
  /(?:^|\/)(?:debate|scratch|brain)\//,
  /(?:^|\/)[^/]*(?:OPERATIONAL_AUDIT|_AND_PLAN|_COMPREHENSION_PLAN|COUNTER_CRITIQUE|FORENSIC_CRITIQUE)[^/]*$/i,
];

/** Written so that this file does not match itself. "/home/node" and the like are no person's folder, so Linux is left out. */
const LOCAL_PATH_RE = /\b[A-Za-z]:[\\/]+User[s][\\/]|\/[a-z]\/User[s]\/|\/User[s]\/[A-Za-z0-9._-]+\/(?:Desktop|Documents|Downloads)\b/i;
/**
 * Claims that were found to be false and struck (SPEC_AMENDMENT_2026-12-20 A7, A8). Only the amendment that strikes them
 * may name them. The patterns do not match themselves.
 */
const STRUCK: readonly (readonly [string, RegExp])[] = [
  ["a version of the TCF that does not exist (the standard is 2.3)", /TCF[ _-]?(?:v|version )?2\.[4-9]/i],
  ["a CVE that was rejected", /CVE-2026-1181[7]0/],
];
const STRIKES_THEM = "SPEC_AMENDMENT_2026-12-20.md";
const MAX_TEXT_BYTES = 20_000_000;

/** Files that Git tracks, or would add with `git add -A`. */
export function publicFiles(root: string): readonly string[] {
  const listed = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 20_000_000 });
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr.trim()}`);
  return listed.stdout.split("\0").filter((f) => f !== "");
}

export function publicTreeProblems(files: readonly string[], read: (file: string) => string): readonly string[] {
  return files.flatMap((file) => {
    if (PRIVATE_PATHS.some((re) => re.test(file))) return [`${file} is a private file. Add it to .gitignore, and run git rm --cached if it is tracked`];
    const lines = read(file).split("\n");
    const found = (what: string, re: RegExp): readonly string[] => {
      const line = lines.findIndex((text) => re.test(text));
      return line < 0 ? [] : [`${file}:${line + 1} holds ${what}`];
    };
    return [...found("a path of a personal computer", LOCAL_PATH_RE), ...(file === STRIKES_THEM ? [] : STRUCK.flatMap(([what, re]) => found(what, re)))];
  });
}

export const checkPublicTree = (root: string): readonly string[] =>
  publicTreeProblems(publicFiles(root), (file) => {
    const full = path.join(root, file);
    // A file that was deleted but not yet committed is listed too.
    if (!fs.existsSync(full) || fs.statSync(full).size > MAX_TEXT_BYTES) return "";
    return fs.readFileSync(full, "latin1");
  });
