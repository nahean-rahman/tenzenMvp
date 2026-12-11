// File storage drivers (ADR-001: Vercel Blob; B-01 workaround: local disk outside production).
// - `blob`: @vercel/blob with a short-lived client token for the browser upload. The store is PRIVATE (ADR-004):
//   every object is put with access "private" and only ever reached through a presigned GET minted by UPL-05
//   after the permission + ownership check, or streamed by the public-image route for visibility=public.
// - `local`: files under <repo>/.local/uploads for automated tests only (APP_ENV=test) when BLOB_READ_WRITE_TOKEN is
//   absent. Development uses the Vercel Blob store `tenzen-dev-files` from the Development environment (ADR-013).
//   Uploads use an HMAC-signed PUT URL; downloads an HMAC-signed GET URL (5 min). Only APP_ENV development/test:
//   staging and production run on Vercel, whose disk is ephemeral, so without a Blob token uploads answer 503
//   `storage_unavailable` instead of silently losing files (review M0 N4).
import { createHmac, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { del, get, getDownloadUrl, head, issueSignedToken, presignUrl, put } from "@vercel/blob";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { getEnv, type Env } from "@/env";
import { nowMs } from "../clock";
import { ApiError } from "../http/errors";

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
  /** Replaces the stored bytes (UPL-02 image re-encode, security L-2). */
  overwrite(ref: StoredObjectRef, bytes: Uint8Array, contentType: string): Promise<void>;
  /**
   * A short-lived URL the client is redirected to (UPL-05). `attachment` makes the storage host send
   * `Content-Disposition: attachment` (everything except re-encoded images, security L-2).
   */
  downloadUrl(ref: StoredObjectRef, ttlMs: number, fileName: string, disposition?: Disposition): Promise<string>;
}

export type Disposition = "inline" | "attachment";

/** Security L-2: only images (sniffed and re-encoded at UPL-02) may render inline; every other file downloads. */
export function dispositionFor(mime: string): Disposition {
  return INLINE_SAFE_MIME.has(mime) ? "inline" : "attachment";
}
const INLINE_SAFE_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);

/** CSP for responses that serve file bytes from this origin (local driver, public files): no script, no framing. */
export const FILE_CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'none'";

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
  async overwrite(ref, bytes) {
    await this.write(ref, bytes);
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
  async overwrite(ref, bytes, contentType) {
    await put(ref.storageKey, Buffer.from(bytes), {
      access: "private",
      token: blobToken(),
      contentType,
      addRandomSuffix: false,
      allowOverwrite: true,
    });
  },
  async downloadUrl(ref, ttlMs, _fileName, disposition = "attachment") {
    // Private store (ADR-004): never hand out the raw blob URL, even for public assets.
    const validUntil = nowMs() + ttlMs;
    const signed = await issueSignedToken({
      token: blobToken(),
      pathname: ref.storageKey,
      operations: ["get"],
      validUntil,
    });
    const url = (await presignUrl(signed, { operation: "get", pathname: ref.storageKey, validUntil, access: "private" }))
      .presignedUrl;
    // Security L-2: Blob answers `?download=1` with Content-Disposition: attachment (the @vercel/blob getDownloadUrl
    // convention). The storage host is a separate origin, so even an inline render cannot reach Tenzen cookies.
    return disposition === "attachment" ? getDownloadUrl(url) : url;
  },
};

/** Storage is not configured for this environment: 503 with `details.reason = storage_unavailable` (N4). */
export class StorageUnavailableError extends ApiError {
  override readonly status = 503;
  constructor() {
    super("INTERNAL_ERROR", "File uploads are temporarily unavailable. Try again later.", {
      reason: "storage_unavailable",
    });
  }
}

/** The local disk driver is for development and test only (never staging or production, N4). */
export function localDriverAllowed(env: Pick<Env, "APP_ENV"> = getEnv()): boolean {
  return env.APP_ENV === "test";
}

/** Blob when a token is configured; local disk in automated tests; otherwise 503 storage_unavailable. */
export function selectStorage(env: Pick<Env, "APP_ENV" | "BLOB_READ_WRITE_TOKEN"> = getEnv()): StorageDriver {
  if (env.BLOB_READ_WRITE_TOKEN) return blobDriver;
  if (localDriverAllowed(env)) return localDriver;
  throw new StorageUnavailableError();
}

export function driverByName(name: DriverName, env: Pick<Env, "APP_ENV"> = getEnv()): StorageDriver {
  if (name === "blob") return blobDriver;
  if (!localDriverAllowed(env)) throw new StorageUnavailableError();
  return localDriver;
}

/** RFC 5987 encoding for `filename*` (encodeURIComponent leaves ' ( ) * unescaped). */
function rfc5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Content-Disposition for served files: images inline, everything else as an attachment, under the upload's own
 * (sanitised) name with an ASCII fallback and an RFC 6266 `filename*` (review M0 S5: no hardcoded file.pdf).
 */
export function contentDisposition(mime: string, originalName: string | null | undefined): string {
  const name = (originalName ?? "").trim() || "file";
  const ascii = name.replace(/[^\x20-\x7e]|["\\;]/g, "_");
  return `${dispositionFor(mime)}; filename="${ascii}"; filename*=UTF-8''${rfc5987(name)}`;
}
