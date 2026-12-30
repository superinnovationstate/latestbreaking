/**
 * OpenSSH SSHSIG Binary Parser & FIDO UP+UV Flags Enforcer (CRIT-03 / SPEC_AMENDMENT A4)
 *
 * OpenSSH `allowed_signers` does NOT enforce `verify-required` on raw `sk-ssh-ed25519@openssh.com`
 * keys (only on SSH certificates). Therefore, every `ed25519-sk` signature MUST pass BOTH:
 *   1. Deterministic binary SSHSIG flags parsing asserting `(flags & 0x05) === 0x05` (UP + UV), AND
 *   2. Cryptographic signature verification via `ssh-keygen -Y verify` against `editors.allowed_signers`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const FIDO_FLAG_UP = 0x01;
export const FIDO_FLAG_UV = 0x04;

export interface ParsedSshSig {
  readonly algorithm: string;
  readonly namespace: string;
  readonly hashAlg: string;
  readonly rawSigLen: number;
  readonly flags: number | null;
  readonly counter: number | null;
  readonly userPresence: boolean;
  readonly userVerification: boolean;
}

/** One armored block and nothing around it, so this parser and OpenSSH cannot read different bytes. */
const ARMOR_RE = /^-----BEGIN SSH SIGNATURE-----\r?\n([A-Za-z0-9+/\r\n]+={0,2})\r?\n-----END SSH SIGNATURE-----$/;

export function parseSshSigFidoFlags(sigArmoredText: string): ParsedSshSig {
  const base64 = ARMOR_RE.exec(sigArmoredText.trim())?.[1];
  if (base64 === undefined) throw new Error("Not one armored SSHSIG block");
  const buf = Buffer.from(base64, "base64");
  let off = 0;

  const readUint32 = (): number => {
    if (off + 4 > buf.length) throw new Error("Unexpected EOF reading uint32 in SSHSIG");
    const v = buf.readUInt32BE(off);
    off += 4;
    return v;
  };
  const readString = (): Buffer => {
    const len = readUint32();
    if (off + len > buf.length) throw new Error("Unexpected EOF reading string in SSHSIG");
    const slice = buf.subarray(off, off + len);
    off += len;
    return slice;
  };

  if (buf.length < 10) throw new Error("Truncated SSHSIG payload");
  const magic = buf.subarray(0, 6).toString("ascii");
  if (magic !== "SSHSIG") throw new Error(`Invalid SSHSIG magic: ${magic}`);
  off = 6;
  const version = readUint32();
  if (version !== 1) throw new Error(`Unsupported SSHSIG version: ${version}`);

  readString(); // publickey
  const namespace = readString().toString("utf8");
  readString(); // reserved
  const hashAlg = readString().toString("utf8");
  const sigBlob = readString();
  if (off !== buf.length) throw new Error("Trailing bytes after the SSHSIG signature");

  let sOff = 0;
  const sReadString = (): Buffer => {
    if (sOff + 4 > sigBlob.length) throw new Error("Unexpected EOF in inner SSHSIG signature blob");
    const len = sigBlob.readUInt32BE(sOff);
    sOff += 4;
    if (sOff + len > sigBlob.length) throw new Error("Unexpected EOF reading inner SSHSIG string");
    const slice = sigBlob.subarray(sOff, sOff + len);
    sOff += len;
    return slice;
  };

  const algorithm = sReadString().toString("ascii");
  const rawSig = sReadString();
  if (algorithm === "sk-ssh-ed25519@openssh.com") {
    if (sOff + 5 !== sigBlob.length) {
      throw new Error("sk-ssh-ed25519@openssh.com signature must end with one flags byte and a 4-byte counter");
    }
    const flags = sigBlob[sOff]!;
    const counter = sigBlob.readUInt32BE(sOff + 1);
    return {
      algorithm,
      namespace,
      hashAlg,
      rawSigLen: rawSig.length,
      flags,
      counter,
      userPresence: (flags & FIDO_FLAG_UP) === FIDO_FLAG_UP,
      userVerification: (flags & FIDO_FLAG_UV) === FIDO_FLAG_UV,
    };
  }

  return {
    algorithm,
    namespace,
    hashAlg,
    rawSigLen: rawSig.length,
    flags: null,
    counter: null,
    userPresence: false,
    userVerification: false,
  };
}

export type SshKeygenVerifyFn = (params: {
  readonly messageBytes: Buffer;
  readonly signatureArmor: string;
  readonly allowedSignersLine: string;
  readonly principal: string;
  readonly namespace: string;
}) => boolean;

/** Default OS `ssh-keygen -Y verify` runner (fail-closed on any non-zero exit). */
export function defaultSshKeygenVerify(params: {
  readonly messageBytes: Buffer;
  readonly signatureArmor: string;
  readonly allowedSignersLine: string;
  readonly principal: string;
  readonly namespace: string;
}): boolean {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-sshsig-"));
  try {
    const allowedPath = path.join(tmpDir, "allowed_signers");
    const sigPath = path.join(tmpDir, "payload.sig");
    fs.writeFileSync(allowedPath, `${params.allowedSignersLine.trim()}\n`, { mode: 0o600 });
    fs.writeFileSync(sigPath, params.signatureArmor, { mode: 0o600 });

    execFileSync(
      "ssh-keygen",
      ["-Y", "verify", "-f", allowedPath, "-I", params.principal, "-n", params.namespace, "-s", sigPath],
      { input: params.messageBytes, stdio: ["pipe", "pipe", "pipe"], timeout: 15_000 },
    );
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const SK_PUBLIC_KEY_LINE_RE = /^sk-ssh-ed25519@openssh\.com [A-Za-z0-9+/]+={0,2}(?: [^\r\n]*)?$/;
const PRINCIPAL_RE = /^[A-Za-z0-9][A-Za-z0-9._@+-]{1,127}$/;

export type SkSignatureCheck =
  | { readonly kind: "ok" }
  | {
      readonly kind: "failed";
      readonly reason: "invalid_signature" | "wrong_purpose" | "fido_up_missing" | "fido_uv_missing";
      readonly detail: string;
    };

/**
 * The single hardware-signature check (SPEC_AMENDMENT A4): FIDO UP+UV flags first, then OpenSSH's own
 * cryptographic verification. Both must pass. Used for page signatures and owner documents alike.
 */
export function verifySkSshSignature(params: {
  readonly messageBytes: Buffer;
  readonly signatureArmor: string;
  readonly namespace: string;
  readonly principal: string;
  readonly publicKeyLine: string;
  readonly sshKeygenVerify?: SshKeygenVerifyFn;
}): SkSignatureCheck {
  // The two values below are written into an allowed_signers line, so they must be single tokens.
  if (!SK_PUBLIC_KEY_LINE_RE.test(params.publicKeyLine)) {
    return { kind: "failed", reason: "invalid_signature", detail: "Registry key is not an sk-ssh-ed25519@openssh.com public key line" };
  }
  if (!PRINCIPAL_RE.test(params.principal)) {
    return { kind: "failed", reason: "invalid_signature", detail: "Registry principal is not a valid allowed_signers principal" };
  }
  const parsed = parseSshSigFidoFlags(params.signatureArmor);
  if (parsed.algorithm !== "sk-ssh-ed25519@openssh.com") {
    return { kind: "failed", reason: "invalid_signature", detail: `Expected sk-ssh-ed25519@openssh.com SSHSIG, got ${parsed.algorithm}` };
  }
  if (parsed.namespace !== params.namespace) {
    return { kind: "failed", reason: "wrong_purpose", detail: `SSHSIG namespace '${parsed.namespace}' != '${params.namespace}'` };
  }
  if (!parsed.userPresence) {
    return { kind: "failed", reason: "fido_up_missing", detail: "Hardware FIDO User Presence (UP) flag missing" };
  }
  if (!parsed.userVerification) {
    return { kind: "failed", reason: "fido_uv_missing", detail: "Hardware FIDO User Verification (UV / PIN) flag missing (CRIT-03)" };
  }
  const verified = (params.sshKeygenVerify ?? defaultSshKeygenVerify)({
    messageBytes: params.messageBytes,
    signatureArmor: params.signatureArmor,
    allowedSignersLine: `${params.principal} namespaces="${params.namespace}" ${params.publicKeyLine}`,
    principal: params.principal,
    namespace: params.namespace,
  });
  return verified ? { kind: "ok" } : { kind: "failed", reason: "invalid_signature", detail: "ssh-keygen -Y verify failed" };
}
