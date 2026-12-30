# Approved Dependency Ledger (`SUP-06`)

**Policy (`SUP-06`):** No runtime or dev dependency may be added to `package.json` or `pnpm-lock.yaml` without a human-approved row in this ledger (CODEOWNERS protected).
**Public Client Surface (`SIG-08`):** Zero npm packages are ever bundled into `/tools/*` calculators or public HTML pages.

## Stage 0 — Active Dependencies (`pnpm-lock.yaml`)

| Name | Version Policy | Scope | Purpose | Why Platform Is Not Enough | Registry Link Checked | Licence | Approval Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| *(none)* | — | Node.js / pnpm | Stage 0 governance & schema verification runs on zero-dependency Node.js 26 ESM (`scripts/verify-stage0.mjs`) | Platform (`node:crypto`, `node:fs`, `node:path`) suffices | N/A | N/A | **Active (Stage 0)** |

## Stage 0 — Python Pinned Step 0 Statistical Gate (`step0/uv.lock`, `F21`)

| Name | Exact Pin | Scope | Purpose | Why Platform Is Not Enough | Registry Link Checked | Licence | Approval Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `numpy` | `2.4.4` (SHA-256 locked in `step0/uv.lock`) | `step0/` offline evaluator | Runs verbatim pre-registered `step0/step0_sim.py` Bayesian $t_{K-1}$ grid evaluator | Python stdlib lacks vectorized array operations used verbatim in `step0_sim.py` | https://pypi.org/project/numpy/2.4.4/ checked 2026-12-21 | BSD-3-Clause | **Active (Stage 0 — F21)** |

## Stage 1 — Active Dev Dependencies (`pnpm-lock.yaml`, 0 Runtime Public Dependencies per `SIG-08`)

| Name | Version Policy (`SUP-01`) | Scope | Purpose | Why Platform Is Not Enough | Registry Link Checked | Licence | Approval Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `typescript` | `7.1.2` (latest `7.1.x`) | devDependency | Native Go `tsgo` static typechecker enforcing branded `VerifiedSignature` (`STY-01`) and `assertNever` (`STY-02`) | Node.js type stripping does not enforce compile-time type checks | https://www.npmjs.com/package/typescript checked 2026-12-21 | Apache-2.0 | **Active (Stage 1)** |
| `esbuild` | `0.28.2` (latest `0.28.x`) | devDependency | Bundles zero-npm calculator modules into single-file ESM (`< 20 KB` Brotli) + deterministic hashes | Node.js has no built-in ESM bundler/minifier | https://www.npmjs.com/package/esbuild checked 2026-12-21 | MIT | **Active (Stage 1)** |
| `undici` | `8.14.1` (latest `8.14.x`) | devDependency / Zone 1 ingestion | Explicit `undici.request()` with `Accept-Encoding: identity` & DNS-pinned IP validation (`SEC-06`) | Built-in `fetch()` auto-decompresses with no toggle to disable (`F15`) | https://www.npmjs.com/package/undici checked 2026-12-21 | MIT | **Active (Stage 1)** |
| `@types/node` | `26.6.12` (latest `26.x`) | devDependency | TypeScript declarations for Node.js 26 built-in modules (`node:crypto`, `node:fs`, `node:test`, `node:zlib`) | TypeScript does not bundle Node.js standard library type definitions | https://www.npmjs.com/package/@types/node checked 2026-12-21 | MIT | **Active (Stage 1)** |

## Declined

Decided on 23 December 2026 (`SPEC_AMENDMENT_2026-12-23.md` B5, B8). Each would change the pinned lockfile for something the repository already does.

| Name | Wanted for | Used instead |
| :--- | :--- | :--- |
| `@playwright/test` | Browser gates in three engines | Chrome or Edge over the DevTools protocol (`scripts/lib/browser.ts`). Firefox and WebKit are not measured. |
| `@stryker-mutator/core` | Mutation testing | Committed mutants (`gates/mutants/`), which must all be caught |
| `wrangler` | Deploying the Worker | Cloudflare's REST API (`scripts/deploy-edge.ts`) |
