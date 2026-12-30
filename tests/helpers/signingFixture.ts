/**
 * In-memory keys, an owner-signed registry and signable pages for tests.
 * SIG-03: every key pair is created per test run and never written to disk.
 */
import crypto from "node:crypto";
import { countAnalysisWords, MIN_ANALYSIS_WORDS } from "../../packages/compiler/src/addedValue.ts";
import { compilePage, type CompiledPageResult, type CompilePageParams } from "../../packages/compiler/src/renderer.ts";
import type { AdBootReference } from "../../packages/contracts/src/adMarkup.ts";
import {
  parseDeskLocalDate,
  parseUtcTimestamp,
  type AssetHashEntry,
  type KeyRegistryDocument,
  type KeyRegistryEntry,
  type OwnerRootKey,
  type PageSignatureEnvelope,
  type PageSourceDocument,
  type UtcTimestamp,
} from "../../packages/contracts/src/types.ts";
import type { PageSigningFields } from "../../packages/signing/canonical.ts";
import {
  KEY_REGISTRY_PURPOSE,
  ownerRootFingerprint,
  signOwnerDocumentRfc8032,
  verifyKeyRegistry,
  type VerifiedKeyRegistry,
} from "../../packages/signing/src/keyRegistry.ts";
import { preparePageSigningFields, signPageFieldsRfc8032 } from "../../packages/signing/src/verify.ts";

export interface PemKeyPair {
  readonly publicKey: string;
  readonly privateKey: string;
}

export function ephemeralKeyPair(): PemKeyPair {
  return crypto.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
}

export const TEST_AD_BOOT: AdBootReference = {
  publicPath: "/assets/ad-boot.deadbeef.js",
  sriSha384: "sha384-testtesttesttest",
};

const ADDED_AT = parseUtcTimestamp("2026-12-21T09:00:00Z");
const NOT_BEFORE = parseUtcTimestamp("2026-12-21T09:10:00Z"); // exactly the 600 s activation delay

export interface EphemeralSigningContext {
  readonly owner: PemKeyPair;
  readonly ownerRoot: OwnerRootKey;
  readonly editor: PemKeyPair;
  readonly editorKeyId: string;
  /** CI manifest key: signs edge manifests only. */
  readonly manifest: PemKeyPair;
  readonly nowUtc: UtcTimestamp;
  readonly registryDocument: KeyRegistryDocument;
  readonly keyRegistry: VerifiedKeyRegistry;
}

/** Signs `document` with the context's owner key and returns the minted registry. */
export function mintRegistry(
  ctx: Pick<EphemeralSigningContext, "owner" | "ownerRoot" | "nowUtc">,
  document: KeyRegistryDocument,
): VerifiedKeyRegistry {
  const outcome = verifyKeyRegistry({
    document,
    signature: signOwnerDocumentRfc8032(KEY_REGISTRY_PURPOSE, document, ctx.owner.privateKey),
    ownerRoot: ctx.ownerRoot,
    minimumSequence: 1,
    nowUtc: ctx.nowUtc,
  });
  if (outcome.status !== "verified") throw new Error(outcome.detail);
  return outcome.registry;
}

export function createEphemeralSigningContext(): EphemeralSigningContext {
  const owner = ephemeralKeyPair();
  const editor = ephemeralKeyPair();
  const ownerRoot: OwnerRootKey = { algorithm: "ed25519-rfc8032", publicKey: owner.publicKey };
  const nowUtc = parseUtcTimestamp("2026-12-21T10:00:00Z");
  const editorEntry: KeyRegistryEntry = {
    keyId: "editor-test-1",
    editorId: "editor-1",
    principal: "editor@latestbreaking.test",
    role: "editor",
    algorithm: "ed25519-rfc8032",
    publicKey: editor.publicKey,
    addedAt: ADDED_AT,
    notBefore: NOT_BEFORE,
    revokedAt: null,
  };
  const registryDocument: KeyRegistryDocument = {
    schema_version: 1,
    purpose: KEY_REGISTRY_PURPOSE,
    sequence: 1,
    activation_delay_seconds: 600,
    signing_mode: "ed25519-rfc8032",
    fido_required_flags_mask: 5,
    owner_root_key_fingerprint: ownerRootFingerprint(ownerRoot),
    status: "ACTIVE",
    updated_at: ADDED_AT,
    keys: [editorEntry],
  };
  return {
    owner,
    ownerRoot,
    editor,
    editorKeyId: editorEntry.keyId,
    manifest: ephemeralKeyPair(),
    nowUtc,
    registryDocument,
    keyRegistry: mintRegistry({ owner, ownerRoot, nowUtc }, registryDocument),
  };
}

const FILLER = "This sentence stands in for analysis that an editor still has to write for the finished page.";

/** Adds only what a page still lacks before signing: a byline, enough analysis, and a news page's release. */
export function signablePage(page: PageSourceDocument): PageSourceDocument {
  if (page.plane !== "utility_reference" && page.plane !== "editorial_dispatch") return page;
  const missingWords = Math.max(0, MIN_ANALYSIS_WORDS - countAnalysisWords(page));
  const paragraphs = Math.ceil(missingWords / FILLER.split(" ").length);
  const edited: PageSourceDocument = {
    ...page,
    attribution: {
      kind: "named",
      authorId: "author-1",
      authorName: "Test Author",
      reviewerId: "reviewer-1",
      reviewerName: "Test Reviewer",
      reviewerCredentials: "CPA",
    },
    blocks: [...page.blocks, ...Array.from({ length: paragraphs }, () => ({ kind: "paragraph", text: FILLER }) as const)],
  };
  return page.plane === "utility_reference"
    ? edited
    : {
        ...edited,
        release: {
          kind: "published",
          referencePeriod: "November 2026",
          releasedOn: parseDeskLocalDate("2026-12-10"),
          releaseUrl: "https://www.bls.gov/cpi/",
        },
      };
}

export interface SignedFixture {
  readonly page: PageSourceDocument;
  readonly fields: PageSigningFields;
  readonly envelope: PageSignatureEnvelope;
  readonly compiled: CompiledPageResult;
  /** Compiles the same page again with changed inputs. */
  readonly recompile: (overrides: Partial<CompilePageParams>) => CompiledPageResult;
}

export function compileAndSignPage(
  ctx: EphemeralSigningContext,
  source: PageSourceDocument,
  sameOriginAssets: readonly AssetHashEntry[] = [],
): SignedFixture {
  const page = signablePage(source);
  // With the registry, as the editor's own build has it: it leaves out the links between the cohorts (T-61).
  const unsigned = compilePage({ page, sameOriginAssets, nowUtc: ctx.nowUtc, keyRegistry: ctx.keyRegistry });
  const byline = page.attribution.kind === "named" ? page.attribution : { authorId: "author-1", reviewerId: "reviewer-1" };
  const fields = preparePageSigningFields({
    urlPath: page.urlPath,
    plane: page.plane,
    cohort: page.cohort,
    renderedHtml: unsigned.html,
    sameOriginAssets,
    keyId: ctx.editorKeyId,
    editorId: "editor-1",
    authorId: byline.authorId,
    reviewerId: byline.reviewerId,
    signedAt: ctx.nowUtc,
  });
  const envelope = signPageFieldsRfc8032(fields, ctx.editor.privateKey);
  const base: CompilePageParams = {
    page,
    sameOriginAssets,
    envelope,
    keyRegistry: ctx.keyRegistry,
    nowUtc: ctx.nowUtc,
    adBootRef: TEST_AD_BOOT,
  };
  return { page, fields, envelope, compiled: compilePage(base), recompile: (overrides) => compilePage({ ...base, ...overrides }) };
}
