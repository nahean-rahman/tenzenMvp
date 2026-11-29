// File storage drivers (ADR-001: Vercel Blob; B-01 workaround: local disk outside production).
// - `blob`: @vercel/blob with a short-lived client token for the browser upload. The store is PRIVATE (ADR-004):
//   every object is put with access "private" and only ever reached through a presigned GET minted by UPL-05
//   after the permission + ownership check, or streamed by the public-image route for visibility=public.
// - `local`: files under <repo>/.local/uploads for development and test when BLOB_READ_WRITE_TOKEN is absent.
//   Uploads use an HMAC-signed PUT URL; downloads an HMAC-signed GET URL (5 min). Never used in production.
import { createHmac, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { del, get, head, issueSignedToken, presignUrl } from "@vercel/blob";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { getEnv } from "@/env";
import { nowMs } from "../clock";

export type StorageAccess = "public" | "private";
export type DriverName = "local" | "blob";

export interface StoredObjectRef {
  id: string;
  storageKey: string;
  access: StorageAccess;
}

export interface UploadTarget {
  method: "vercel-blob-client-put" | "local-put";
  /** Access the client must pass to `put()`: always "private" on Blob (ADR-004). */
  access: "private";
  pathname: string;
  clientToken: string;
  /** Local driver only: where to PUT the bytes (same origin). */
  uploadUrl?: string;
  expiresAt: Date;
}

export interface StorageDriver {
  readonly name: DriverName;
  createUploadTarget(ref: StoredObjectRef, contentType: string, maxBytes: number, ttlMs: number): Promise<UploadTarget>;
  /** Full content (uploads are at most 20 MB), or null when nothing is stored. */
  read(ref: StoredObjectRef): Promise<Uint8Array | null>;
  remove(ref: StoredObjectRef): Promise<void>;
  /** A short-lived URL the client is redirected to (UPL-05). */
  downloadUrl(ref: StoredObjectRef, ttlMs: number, fileName: string): Promise<string>;
}

export const UPLOAD_TOKEN_TTL_MS = 60 * 60 * 1000;
export const DOWNLOAD_URL_TTL_MS = 5 * 60 * 1000;

// ---- local ----------------------------------------------------------------------------------------------

function repoRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return process.cwd();
}

export function localUploadRoot(): string {
  return join(repoRoot(), ".local", "uploads");
}

function localPath(storageKey: string): string {
  const root = localUploadRoot();
  const p = resolve(root, storageKey);
  if (!p.startsWith(root + sep)) throw new Error("invalid storage key");
  return p;
}

type LocalScope = "put" | "get";

export function signLocalToken(scope: LocalScope, fileId: string, storageKey: string, expiresAtMs: number): string {
  const sig = createHmac("sha256", getEnv().AUTH_SECRET)
    .update(`${scope}:${fileId}:${storageKey}:${expiresAtMs}`)
    .digest("base64url");
  return `${expiresAtMs}.${sig}`;
}

export function verifyLocalToken(scope: LocalScope, fileId: string, storageKey: string, token: string): boolean {
  const [expRaw, sig] = token.split(".");
  const exp = Number(expRaw);
  if (!sig || !Number.isFinite(exp) || exp < nowMs()) return false;
  const expected = signLocalToken(scope, fileId, storageKey, exp).split(".")[1]!;
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const localDriver: StorageDriver & {
  write(ref: StoredObjectRef, bytes: Uint8Array): Promise<void>;
} = {
  name: "local",
  async createUploadTarget(ref, _contentType, _maxBytes, ttlMs) {
    const exp = nowMs() + ttlMs;
    return {
      method: "local-put",
      access: "private",
      pathname: ref.storageKey,
      clientToken: signLocalToken("put", ref.id, ref.storageKey, exp),
      uploadUrl: `/api/v1/uploads/${ref.id}/local-content`,
      expiresAt: new Date(exp),
    };
  },
  async write(ref, bytes) {
    const p = localPath(ref.storageKey);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, bytes);
  },
  async read(ref) {
    const p = localPath(ref.storageKey);
    try {
      await stat(p);
    } catch {
      return null;
    }
    return new Uint8Array(await readFile(p));
  },
  async remove(ref) {
    await rm(localPath(ref.storageKey), { force: true });
  },
  async downloadUrl(ref, ttlMs) {
    const exp = nowMs() + ttlMs;
    const token = signLocalToken("get", ref.id, ref.storageKey, exp);
    return `/api/v1/uploads/${ref.id}/local-content?token=${encodeURIComponent(token)}`;
  },
};

// ---- Vercel Blob ----------------------------------------------------------------------------------------

function blobToken(): string {
  const t = getEnv().BLOB_READ_WRITE_TOKEN;
  if (!t) throw new Error("Blob storage is not configured.");
  return t;
}

export const blobDriver: StorageDriver = {
  name: "blob",
  async createUploadTarget(ref, contentType, maxBytes, ttlMs) {
    const validUntil = nowMs() + ttlMs;
    const clientToken = await generateClientTokenFromReadWriteToken({
      token: blobToken(),
      pathname: ref.storageKey,
      allowedContentTypes: [contentType],
      maximumSizeInBytes: maxBytes,
      validUntil,
      addRandomSuffix: false,
      allowOverwrite: false,
    });
    return {
      method: "vercel-blob-client-put",
      access: "private",
      pathname: ref.storageKey,
      clientToken,
      expiresAt: new Date(validUntil),
    };
  },
  async read(ref) {
    try {
      await head(ref.storageKey, { token: blobToken() });
    } catch {
      return null;
    }
    const res = await get(ref.storageKey, { access: "private", token: blobToken(), useCache: false });
    if (!res?.stream) return null;
    return new Uint8Array(await new Response(res.stream).arrayBuffer());
  },
  async remove(ref) {
    await del(ref.storageKey, { token: blobToken() });
  },
  async downloadUrl(ref, ttlMs) {
    // Private store (ADR-004): never hand out the raw blob URL, even for public assets.
    const validUntil = nowMs() + ttlMs;
    const signed = await issueSignedToken({
      token: blobToken(),
      pathname: ref.storageKey,
      operations: ["get"],
      validUntil,
    });
    return (await presignUrl(signed, { operation: "get", pathname: ref.storageKey, validUntil, access: "private" }))
      .presignedUrl;
  },
};

/** Blob when a token is configured; local disk otherwise, except in production (refused). */
export function selectStorage(): StorageDriver {
  const env = getEnv();
  if (env.BLOB_READ_WRITE_TOKEN) return blobDriver;
  if (env.APP_ENV === "production") throw new Error("File storage is not configured for production.");
  return localDriver;
}

export function driverByName(name: DriverName): StorageDriver {
  return name === "blob" ? blobDriver : localDriver;
}
