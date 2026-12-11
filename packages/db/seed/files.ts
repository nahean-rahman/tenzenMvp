// Seed file bytes through the storage driver of the environment (ADR-004), so seeded documents are openable through
// UPL-05 exactly like uploaded ones. Mirrors apps/web/src/server/storage selectStorage():
// - BLOB_READ_WRITE_TOKEN set (staging on Vercel, vercel-build.sh) -> Vercel Blob, private store;
// - APP_ENV test -> local disk under <repo>/.local/uploads (what the app's local driver reads; automated tests only,
//   ADR-013: development has the `tenzen-dev-files` Blob token from the Vercel Development environment);
// - anything else -> no driver: files are not written and the caller keeps documents on the shared sample row.
// Idempotent: local files are rewritten with the same bytes; blobs that already exist are left alone.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { head, put } from "@vercel/blob";
import { SAMPLE_DOC_ID } from "./catalog";
import { log, uid, type Db } from "./helpers";

export type SeedDriver = "local" | "blob";

export function seedStorageDriver(env: NodeJS.ProcessEnv = process.env): SeedDriver | null {
  if (env.BLOB_READ_WRITE_TOKEN) return "blob";
  const appEnv = env.APP_ENV ?? "development";
  return appEnv === "test" ? "local" : null;
}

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

/** Same location as the app's localUploadRoot()/localPath(). */
function localPath(storageKey: string): string {
  const root = join(repoRoot(), ".local", "uploads");
  const p = resolve(root, storageKey);
  if (!p.startsWith(root + sep)) throw new Error(`seed: invalid storage key ${storageKey}`);
  return p;
}

export async function putSeedFile(
  driver: SeedDriver,
  storageKey: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<"written" | "exists"> {
  if (driver === "local") {
    const p = localPath(storageKey);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, bytes);
    return "written";
  }
  const token = process.env.BLOB_READ_WRITE_TOKEN!;
  try {
    await head(storageKey, { token });
    return "exists";
  } catch {
    // Not stored yet (BlobNotFoundError): put it.
  }
  await put(storageKey, Buffer.from(bytes), {
    access: "private",
    token,
    contentType,
    addRandomSuffix: false,
    allowOverwrite: true,
  });
  return "written";
}

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "database", "seed", "assets");

/** Photo-type evidence gets the sample PNG (image viewer); every other document the sample PDF. */
const PHOTO_KINDS = new Set(["factory_evidence"]);

/**
 * Gives every seeded verification document its own stored file (WF-062 / WF-086 viewer, UPL-05): one file_objects
 * row per document, attached to it (`attached_type = Document`), purpose `verification_document`, private, owned by
 * the uploader and the supplier company, with the bytes put through the environment's driver. Documents still on the
 * shared SAMPLE_DOC_ID row (which UPL-05 serves to nobody) are repointed; a re-run rewrites nothing in the database
 * and only re-puts missing bytes. Runs after every other seed step.
 */
export async function seedDocumentFiles(db: Db): Promise<void> {
  const driver = seedStorageDriver();
  if (!driver) {
    console.log("seed: document files skipped (no storage driver: set BLOB_READ_WRITE_TOKEN on staging)");
    return;
  }
  const assets = {
    pdf: { bytes: readFileSync(join(ASSETS, "sample-document.pdf")), mime: "application/pdf", ext: ".pdf" },
    png: { bytes: readFileSync(join(ASSETS, "sample-photo.png")), mime: "image/png", ext: ".png" },
  };
  const docs = await db.document.findMany({
    where: {
      ownerType: "supplier_company",
      verificationCaseId: { not: null },
      fileObjectId: { not: null },
      status: { not: "not_uploaded" },
      deletedAt: null,
    },
    select: { id: true, kind: true, fileObjectId: true, fileName: true, uploadedById: true, ownerId: true, createdAt: true },
  });
  // Only seed documents: on the shared sample row, or already on their deterministic seed file.
  const seeded = docs.filter((d) => d.fileObjectId === SAMPLE_DOC_ID || d.fileObjectId === uid(`file:${d.id}`));
  let repointed = 0;
  let written = 0;
  for (const d of seeded) {
    const asset = PHOTO_KINDS.has(d.kind) ? assets.png : assets.pdf;
    const fileId = uid(`file:${d.id}`);
    const storageKey = `private/verification_document/${fileId}${asset.ext}`;
    const fileName = (d.fileName ?? `${d.kind}.pdf`).replace(/\.[a-z0-9]+$/i, "") + asset.ext;
    if ((await putSeedFile(driver, storageKey, asset.bytes, asset.mime)) === "written") written += 1;
    if (d.fileObjectId === fileId) continue;
    await db.$transaction([
      db.fileObject.createMany({
        skipDuplicates: true,
        data: [
          {
            id: fileId,
            storageKey,
            driver,
            visibility: "private",
            mime: asset.mime,
            sizeBytes: asset.bytes.length,
            sha256: createHash("sha256").update(asset.bytes).digest("hex"),
            originalName: fileName,
            purpose: "verification_document",
            status: "attached",
            ownerId: d.uploadedById,
            companyKind: "supplier",
            companyId: d.ownerId,
            attachedType: "Document",
            attachedId: d.id,
            createdAt: d.createdAt,
            updatedAt: d.createdAt,
          },
        ],
      }),
      db.document.updateMany({
        where: { id: d.id, fileObjectId: SAMPLE_DOC_ID },
        data: { fileObjectId: fileId, fileName, sizeBytes: asset.bytes.length },
      }),
    ]);
    repointed += 1;
  }
  log(`document files (${driver})`, seeded.length);
  if (repointed) log("documents repointed", repointed);
  if (driver === "blob" && written) log("document blobs written", written);
}
