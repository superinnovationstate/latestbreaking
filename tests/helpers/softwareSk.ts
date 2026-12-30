/**
 * A software stand-in for a FIDO2 security key. It makes genuine sk-ssh-ed25519 SSHSIG signatures that
 * OpenSSH's own `ssh-keygen -Y verify` accepts, with whatever UP and UV flags a test asks for.
 */
import crypto from "node:crypto";
import { computeRawSha256Hex } from "../../packages/signing/canonical.ts";

const KEY_TYPE = "sk-ssh-ed25519@openssh.com";
const APPLICATION = "ssh:latestbreaking";

const uint32 = (n: number): Buffer => {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(n);
  return out;
};
const sshString = (value: string | Buffer): Buffer => {
  const bytes = Buffer.from(value);
  return Buffer.concat([uint32(bytes.length), bytes]);
};
const sha256 = (data: string | Buffer): Buffer => Buffer.from(computeRawSha256Hex(data), "hex");

export interface SoftwareSecurityKey {
  readonly publicKeyLine: string;
  /** Default flags are 0x05: user present (0x01) and user verified (0x04). */
  sign(message: Buffer, namespace: string, flags?: number): string;
}

export function createSoftwareSecurityKey(): SoftwareSecurityKey {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const rawPublicKey = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url");
  const keyBlob = Buffer.concat([sshString(KEY_TYPE), sshString(rawPublicKey), sshString(APPLICATION)]);
  return {
    publicKeyLine: `${KEY_TYPE} ${keyBlob.toString("base64")} test-key`,
    sign(message, namespace, flags = 0x05) {
      const signedData = Buffer.concat([
        Buffer.from("SSHSIG"),
        sshString(namespace),
        sshString(""),
        sshString("sha256"),
        sshString(sha256(message)),
      ]);
      const flagsAndCounter = Buffer.concat([Buffer.from([flags]), uint32(1)]);
      const signature = crypto.sign(null, Buffer.concat([sha256(APPLICATION), flagsAndCounter, sha256(signedData)]), privateKey);
      const blob = Buffer.concat([
        Buffer.from("SSHSIG"),
        uint32(1),
        sshString(keyBlob),
        sshString(namespace),
        sshString(""),
        sshString("sha256"),
        sshString(Buffer.concat([sshString(KEY_TYPE), sshString(signature), flagsAndCounter])),
      ]);
      const lines = blob.toString("base64").match(/.{1,70}/g) ?? [];
      return `-----BEGIN SSH SIGNATURE-----\n${lines.join("\n")}\n-----END SSH SIGNATURE-----\n`;
    },
  };
}
