---
name: change-a-gate
description: Use when adding a new CI gate or gate case (T-xx), changing a gate's pass condition, tier or scope, retiring a gate, or when a gate fails and you are tempted to change the gate rather than the code.
---

# Add, change or retire a gate

## Rules that bind
- **AGT-03:** never weaken a gate in the same PR as the change that breaks it.
- **TEST-01:** the registry is the single list of gates in force.
- **TEST-02:** every safety gate must be mutation-tested.
- **AGENTS.md §0:** no verification gaming.

## Steps

1. **Find the current definition.** Open `gates/registry.yaml`, then the section it names:
   - FINAL_PLAN R3.14 or R3.16;
   - FINAL §0.4.13 or §10.4;
   - APS §0.5.7.

   Ignore superseded table rows (AGT-05).
2. **Decide which case applies:**
   - **Adding a case** (stricter): proceed.
   - **Weakening** (looser, skipped, excluded, retired): open a separate PR labelled `gate-change`. Attach evidence that the gate is wrong: the spec line that supersedes it, or a reproducible false positive with its output. The owner must approve it.
   - **"The gate is flaky":** treat it as a defect (SKILL_ISSUES "## What not to fake"). Find the race or the network dependency. Never mark it flaky to merge.
3. **Write the test:**
   - Its title starts with the gate ID.
   - It uses the tier from D-30. PR-tier tests are hermetic (TEST-03).
   - Fixtures are built through the real parsers (R3.16 D78).
4. **Prove it bites.** Commit at least one mutant per safety property, and show the gate red on it and green on the fix (TEST-02). Paste both outputs in the PR.
5. **Register it.** Add or update the registry entry: ID, `defined_by`, tier, owner, test path, status.
6. **Report** with AGT-06. Gate paths are protected (AGT-02); request independent review (AGT-07).
