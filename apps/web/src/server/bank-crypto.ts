// D-25 J4: supplier bank details are stored encrypted (AES-256-GCM); only last4 and the bank name are in clear.
// The key is never in the database or the seed. It is derived (HKDF-SHA256) from the AUTH_SECRET environment secret
// with a purpose label, so no new secret is needed; `enc_key_version` records which derivation was used so a
// dedicated key can be introduced later without breaking existing rows.
// Format of every *_enc column: 1 byte version | 12 bytes IV | 16 bytes tag | ciphertext.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { getEnv } from "@/env";

export const BANK_ENC_KEY_VERSION = 1;
const FORMAT = 1;

function key(version: number): Buffer {
  if (version !== BANK_ENC_KEY_VERSION) throw new Error(`unknown bank encryption key version ${version}`);
  return Buffer.from(hkdfSync("sha256", getEnv().AUTH_SECRET, "tenzen.shop", "supplier-bank-account:v1", 32));
}

export function encryptField(plain: string, version = BANK_ENC_KEY_VERSION): Uint8Array<ArrayBuffer> {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(version), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const out = Buffer.concat([Buffer.from([FORMAT]), iv, cipher.getAuthTag(), ct]);
  return new Uint8Array(out);
}

export function decryptField(data: Uint8Array, version = BANK_ENC_KEY_VERSION): string {
  const buf = Buffer.from(data);
  if (buf.length < 29 || buf[0] !== FORMAT) throw new Error("invalid encrypted field");
  const decipher = createDecipheriv("aes-256-gcm", key(version), buf.subarray(1, 13));
  decipher.setAuthTag(buf.subarray(13, 29));
  return Buffer.concat([decipher.update(buf.subarray(29)), decipher.final()]).toString("utf8");
}

/** Last four characters of the account number (digits or capitals), as stored in clear. */
export function last4Of(accountNumber: string): string {
  return accountNumber.replace(/[^0-9A-Z]/g, "").slice(-4).padStart(4, "0");
}
