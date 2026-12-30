/**
 * Artifacts of a public repository are public, and an unchecked draft must never be. A draft therefore passes from one
 * job to the next sealed with AES-256-GCM. Only the two jobs in between hold the key.
 */
import crypto from "node:crypto";

const KEY_RE = /^[0-9a-f]{64}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export function sealKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const hex = env["NEWSROOM_SEAL_KEY"] ?? "";
  if (!KEY_RE.test(hex)) throw new Error("NEWSROOM_SEAL_KEY must be 64 hexadecimal digits");
  return Buffer.from(hex, "hex");
}

function checkSealInputs(key: Buffer, context: string): void {
  if (key.byteLength !== 32) throw new Error("Seal key must be 32 bytes");
  if (context === "") throw new Error("Seal context must not be empty");
}

/** `context` names the run, so a sealed file from another run is refused. */
export function seal(value: unknown, key: Buffer, context: string): string {
  checkSealInputs(key, context);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(context));
  const sealed = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64");
}

export function unseal(text: string, key: Buffer, context: string): unknown {
  checkSealInputs(key, context);
  if (text === "" || text.length % 4 !== 0 || !BASE64_RE.test(text)) throw new Error("Sealed payload is not valid base64");
  const bytes = Buffer.from(text, "base64");
  if (bytes.byteLength < 28) throw new Error("Sealed payload is truncated");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(context)).setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8")) as unknown;
}
