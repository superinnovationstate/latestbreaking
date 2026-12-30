/** Nothing private may reach the public repository (NEWSROOM D6). */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { publicTreeProblems } from "../../scripts/lib/publicTree.ts";

const problems = (files: Readonly<Record<string, string>>): readonly string[] => publicTreeProblems(Object.keys(files), (f) => files[f]!);
/** Put together here, so that this file holds no such path itself. */
const USERS = ["Us", "ers"].join("");

describe("the public tree", () => {
  it("refuses plans, audits, debates and the scratch page", () => {
    for (const name of ["p.html", "archive/x.md", "artifacts/final-plan/a.md", "audit-2026-12-05/probes/a.ts", "audit-2027-01-01/a.md", "AUDIT_2026-12-05.md", "FINAL_PLAN.md", "FINAL_MASTER_SPEC.md", "AD_PLACEMENT_SCIENCE_SPEC.md", "engineering-rules/PLAN_REVIEW.md", "engineering-rules/SOURCES.md", "docs/debate/round-1.md", "OPUS56_XHIGH_OPERATIONAL_AUDIT_AND_PLAN.md", "OPERATION_TOTAL_COMPREHENSION_PLAN.md"]) {
      assert.match(problems({ [name]: "" }).join(), /is a private file/, name);
    }
    assert.deepEqual(problems({ "packages/compiler/src/index.ts": "", "SPEC_AMENDMENT_2026-12-24.md": "", "engineering-rules/README.md": "", "tests/fixtures/p.html": "" }), []);
  });

  it("refuses a path of a personal computer in any spelling, and names the line", () => {
    const lowerUsers = USERS.toLowerCase();
    for (const path of [`C:\\${USERS}\\someone\\x`, `c:\\${lowerUsers}\\someone\\x`, `C:\\\\${USERS}\\\\someone`, `c:/${USERS}/someone`, `/c/${lowerUsers}/someone/x`, `file:///D:/${USERS}/x`, `/${lowerUsers}/someone/desktop/x`]) {
      assert.deepEqual(problems({ "a.md": `first\n${path}` }), ["a.md:2 holds a path of a personal computer"], path);
    }
    assert.deepEqual(problems({ "a.md": `the ${USERS} of the site, /home/runner/work, https://example.gov/${USERS}/list` }), []);
  });

  it("refuses a claim that was struck, except where it is struck", () => {
    // Put together here for the same reason as above.
    const tcf = ["TCF", "v2.4"].join(" ");
    const cve = ["CVE-2026", "118170"].join("-");
    assert.match(problems({ "ops/a.md": `one\ntwo ${tcf}` }).join(), /^ops\/a\.md:2 holds a version of the TCF/);
    assert.match(problems({ "engineering-rules/a.md": cve }).join(), /holds a CVE that was rejected/);
    assert.deepEqual(problems({ "SPEC_AMENDMENT_2026-12-20.md": `${tcf} ${cve}`, "ops/b.md": "IAB TCF v2.3, CVE-2026-143945" }), []);
  });

  it("has every private name in .gitignore too", () => {
    const ignored = fs.readFileSync(".gitignore", "utf8").split("\n");
    for (const rule of ["/archive/", "/artifacts/", "/audit-*/", "/p.html", "/AUDIT_*.md", "/FINAL_*.md", "/AD_PLACEMENT_*.md", "/engineering-rules/PLAN_REVIEW.md", "/engineering-rules/SOURCES.md"]) assert.ok(ignored.includes(rule), rule);
  });
});
