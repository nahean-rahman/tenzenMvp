// T4-F7 backfill: WebP renditions for public images stored before UPL-02 wrote them (seed and staging data).
// Idempotent and re-runnable: for each live public image it renders only the widths that are missing, so a second
// run writes nothing. It never changes an original, a database row or an audit row; it only adds `…/<id>.w<N>.webp`
// objects next to originals. Run with `--dry-run` first (docs/DEPLOYMENT_GUIDE.md "Image renditions backfill").
import { IMAGE_RENDITION_WIDTHS, type ImageRenditionWidth, type UploadPurpose } from "@tenzen/shared";
import { db } from "../db";
import { driverByName, type DriverName, type StoredObjectRef } from "../storage";
import { REENCODABLE } from "./reencode";
import { RENDITION_PURPOSES, readRendition, renderRenditions, storeRenditions } from "./renditions";

export interface BackfillOptions {
  dryRun?: boolean;
  /** Rows read per page (keyset on id). */
  batchSize?: number;
  log?: (line: string) => void;
}

export interface BackfillResult {
  scanned: number;
  /** Images that got at least one new rendition (or would, in a dry run). */
  updated: number;
  /** Images whose renditions were all present already (or that are too narrow for any). */
  complete: number;
  renditionsWritten: number;
  /** Original missing from storage, or bytes that do not decode: logged and skipped. */
  failed: number;
}

export async function backfillRenditions(opts: BackfillOptions = {}): Promise<BackfillResult> {
  const { dryRun = false, batchSize = 100, log = () => undefined } = opts;
  const result: BackfillResult = { scanned: 0, updated: 0, complete: 0, renditionsWritten: 0, failed: 0 };
  let after: string | undefined;
  for (;;) {
    const rows = await db().fileObject.findMany({
      where: {
        deletedAt: null,
        status: { in: ["ready", "attached"] },
        visibility: "public",
        purpose: { in: [...RENDITION_PURPOSES] as UploadPurpose[] },
        mime: { in: [...REENCODABLE] },
        ...(after ? { id: { gt: after } } : {}),
      },
      orderBy: { id: "asc" },
      take: batchSize,
      select: { id: true, driver: true, storageKey: true, visibility: true },
    });
    if (rows.length === 0) break;
    after = rows[rows.length - 1]!.id;
    for (const f of rows) {
      result.scanned += 1;
      const ref: StoredObjectRef = { id: f.id, storageKey: f.storageKey, access: f.visibility as "public" };
      try {
        const driver = driverByName(f.driver as DriverName);
        const missing: ImageRenditionWidth[] = [];
        for (const w of IMAGE_RENDITION_WIDTHS) if (!(await readRendition(driver, ref, w))) missing.push(w);
        if (missing.length === 0) {
          result.complete += 1;
          continue;
        }
        const original = await driver.read(ref);
        if (!original) throw new Error("original not found in storage");
        // Only widths below the original's are ever created, so a "missing" wider width is not a gap.
        const renditions = await renderRenditions(original, missing);
        if (renditions.length === 0) {
          result.complete += 1;
          continue;
        }
        if (!dryRun) await storeRenditions(driver, ref, renditions);
        result.updated += 1;
        result.renditionsWritten += renditions.length;
        log(`${dryRun ? "would write" : "wrote"} ${f.id}: ${renditions.map((r) => `w${r.width}`).join(", ")}`);
      } catch (e) {
        result.failed += 1;
        log(`skipped ${f.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  return result;
}
