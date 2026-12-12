// PRD-12..15 CSV product import (WF-042, D-10 FF_PRODUCT_CSV_IMPORT; BR-PRD-18 proposed). Flow: the supplier
// uploads a CSV (UPL-01/02 purpose product_import_csv), PRD-12 validates it row by row and stores the report and
// the valid rows, PRD-14 creates one product per valid row and submits it to Pending Review through the normal
// PRD-05 path (status machine, audit row, moderation queue, flag-rule hits). BR-PRD-18: a row is valid only if it
// passes the draft checks AND the full submit validation (description, >= 3 images, price, MOQ, unit, lead time,
// required attributes); every other row is skipped and reported. Images are given in the `images` column as
// semicolon-separated product_image upload ids (or their /api/v1/files/<id> URLs) the caller may use.
// Limits: at most 500 data rows; header `name` is required.
// Row numbers in the report are 1-based data rows (the header is row 0), like HS-07.
// Ownership: the upload must be the caller's own; an import belongs to the caller's supplier company (404 otherwise).
import { Prisma } from "@tenzen/db";
import {
  EXPORT_MARKETS,
  INCOTERMS,
  normalizeExportMarkets,
  parseExportMarket,
  productFieldsShape,
  type ExportMarket,
  type productImportCreateSchema,
} from "@tenzen/shared";
import { z } from "zod";
import { actorOf, audit, transition, type RequestMeta } from "../audit";
import { now } from "../clock";
import { db } from "../db";
import { ApiError, conflict, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { driverByName } from "../storage";
import {
  applyInput,
  assertSupplierMaySubmit,
  createDraft,
  emptyState,
  submitInTx,
  supplierOf,
  validateDraft,
  validateForSubmit,
  type ProductState,
} from "./products";
import { refOf } from "./uploads";
import { assertSuspendedSupplierMayWrite } from "./supplier-suspension";

export const MAX_IMPORT_ROWS = 500;
const ATTR_PREFIX = "attr:";
const IMPORT_ATTACH_TYPE = "ProductImport";

/** Template columns (PRD-15), then one `attr:<key>` column per category attribute. */
export const BASE_COLUMNS = [
  "name",
  "sku",
  "description",
  "images",
  "keywords",
  "hs_code",
  "currency",
  "price_type",
  "price_min",
  "price_max",
  "moq",
  "unit",
  "lead_time_days",
  "available_qty",
  "monthly_capacity",
  "materials",
  "certifications",
  "packaging",
  "export_markets",
  "port_of_loading",
  "incoterms",
  "sample_policy",
] as const;
const LIST_SEP = ";";

type ImportRow = Prisma.ProductImportGetPayload<object>;
interface Issue {
  row: number;
  product: string | null;
  field: string;
  issue: string;
  severity: "error" | "warning";
}
interface Staged {
  row: number;
  sku: string | null;
  state: ProductState;
}

// ---- CSV ----------------------------------------------------------------------------------------------------------

/** RFC 4180 parser (quoted fields, doubled quotes, CRLF/LF, UTF-8 BOM). Blank lines are skipped. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === "") quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

// ---- row conversion -----------------------------------------------------------------------------------------------

const fieldsSchema = z.strictObject(productFieldsShape);
const toMinor = (v: string): number | null => {
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  const [w, f = ""] = v.split(".");
  return Number(w) * 100 + Number(f.padEnd(2, "0"));
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An `images` cell token: an upload id, or a Tenzen file URL ending in `/api/v1/files/<id>`. */
const imageIdOf = (token: string): string | null => {
  const id = token.includes("/") ? (token.match(/\/api\/v1\/files\/([^/?#]+)$/)?.[1] ?? "") : token;
  return UUID_RE.test(id) ? id.toLowerCase() : null;
};
const list = (v: string) =>
  v
    .split(LIST_SEP)
    .map((x) => x.trim())
    .filter(Boolean);

const COLUMN_FIELD: Record<string, string> = {
  name: "name",
  description: "description",
  images: "images",
  keywords: "keywords",
  hs_code: "hsCode",
  currency: "currency",
  price_type: "priceType",
  price_min: "priceMin",
  price_max: "priceMax",
  moq: "moq",
  unit: "unit",
  lead_time_days: "leadTimeDays",
  available_qty: "availableQty",
  monthly_capacity: "monthlyCapacity",
  materials: "materials",
  certifications: "certifications",
  packaging: "packaging",
  export_markets: "exportMarkets",
  port_of_loading: "portOfLoading",
  incoterms: "incoterms",
  sample_policy: "samplePolicy",
};
const fieldToColumn = (f: string) => {
  if (f.startsWith("attributes.")) return `${ATTR_PREFIX}${f.slice("attributes.".length).split(".")[0]}`;
  const top = f.split(".")[0]!;
  return Object.entries(COLUMN_FIELD).find(([, v]) => v === top)?.[0] ?? top;
};

type AttrDef = Prisma.CategoryAttributeGetPayload<object>;

function rowToInput(cells: Record<string, string>, attrs: Map<string, AttrDef>) {
  const issues: { field: string; issue: string }[] = [];
  const o: Record<string, unknown> = {};
  const int = (col: string, key: string) => {
    const v = cells[col];
    if (!v) return;
    if (!/^\d+$/.test(v)) issues.push({ field: col, issue: "Enter a whole number." });
    else o[key] = Number(v);
  };
  const str = (col: string, key: string) => {
    if (cells[col]) o[key] = cells[col];
  };
  str("name", "name");
  str("description", "description");
  str("hs_code", "hsCode");
  str("unit", "unit");
  str("materials", "materials");
  str("packaging", "packaging");
  str("port_of_loading", "portOfLoading");
  str("sample_policy", "samplePolicy");
  if (cells.keywords) o.keywords = list(cells.keywords);
  if (cells.images) {
    const tokens = list(cells.images);
    const ids = tokens.map(imageIdOf);
    if (ids.some((x) => x === null)) issues.push({ field: "images", issue: "Use the upload ids (or file links) of your product images, separated by semicolons." });
    else o.images = (ids as string[]).map((uploadId) => ({ uploadId }));
  }
  if (cells.certifications) o.certifications = list(cells.certifications);
  if (cells.export_markets) {
    // CTO decision D10: the spec 04 §2 regions (codes US, EU, UK, CA, JP, AU, ME or their labels), not ISO countries.
    const values = list(cells.export_markets);
    const codes = values.map(parseExportMarket);
    const bad = values.filter((_, i) => codes[i] === null);
    if (bad.length)
      issues.push({
        field: "export_markets",
        issue: `Unknown export markets: ${bad.join(", ")}. Use ${EXPORT_MARKETS.map((m) => m.code).join(", ")}.`,
      });
    else o.exportMarkets = normalizeExportMarkets(codes as ExportMarket[]);
  }
  if (cells.incoterms) {
    const terms = list(cells.incoterms).map((c) => c.toUpperCase());
    const bad = terms.filter((t) => !(INCOTERMS as readonly string[]).includes(t));
    if (bad.length) issues.push({ field: "incoterms", issue: `Unknown Incoterms: ${bad.join(", ")}` });
    else o.incoterms = [...new Set(terms)];
  }
  const currency = (cells.currency || "USD").toUpperCase();
  if (cells.currency) o.currency = currency;
  if (cells.price_type) {
    if (cells.price_type === "tiered") issues.push({ field: "price_type", issue: "Tiered prices can't be imported. Use fixed or range and add tiers in the editor." });
    else o.priceType = cells.price_type;
  }
  for (const [col, key] of [["price_min", "priceMin"], ["price_max", "priceMax"]] as const) {
    const v = cells[col];
    if (!v) continue;
    const minor = toMinor(v);
    if (minor === null) issues.push({ field: col, issue: "Enter a price like 12.50." });
    else o[key] = { amountMinor: minor, currency };
  }
  int("moq", "moq");
  int("lead_time_days", "leadTimeDays");
  int("available_qty", "availableQty");
  int("monthly_capacity", "monthlyCapacity");
  const attributes: Record<string, unknown> = {};
  for (const [col, v] of Object.entries(cells)) {
    if (!col.startsWith(ATTR_PREFIX) || !v) continue;
    const key = col.slice(ATTR_PREFIX.length);
    const d = attrs.get(key);
    if (!d) {
      issues.push({ field: col, issue: "This category has no such attribute." });
      continue;
    }
    if (d.type === "number" || d.type === "unit") {
      const n = Number(v);
      if (!Number.isFinite(n)) issues.push({ field: col, issue: `Enter a number for ${d.name}.` });
      else attributes[key] = n;
    } else if (d.type === "multiselect") attributes[key] = list(v);
    else attributes[key] = v;
  }
  if (Object.keys(attributes).length) o.attributes = attributes;
  return { input: o, issues };
}

// ---- DTO ----------------------------------------------------------------------------------------------------------

const STATUS_API: Record<string, "validating" | "ready" | "committed" | "failed"> = {
  validating: "validating",
  validated: "ready",
  importing: "validating",
  completed: "committed",
  failed: "failed",
  cancelled: "failed",
};

async function importDto(i: ImportRow) {
  const issues = (Array.isArray(i.issues) ? i.issues : []) as unknown as Issue[];
  const created = await db().product.findMany({ where: { productImportId: i.id }, select: { publicId: true }, orderBy: { createdAt: "asc" } });
  return {
    id: i.id,
    status: STATUS_API[i.status] ?? "failed",
    rowsTotal: i.rowCount,
    rowsValid: i.validCount,
    rowsInvalid: i.rowCount - i.validCount,
    errors: issues
      .filter((x) => x.severity === "error")
      .slice(0, 1000)
      .map((x) => ({ row: x.row, product: x.product, field: x.field, message: x.issue })),
    warnings: issues
      .filter((x) => x.severity === "warning")
      .slice(0, 1000)
      .map((x) => ({ row: x.row, product: x.product, field: x.field, message: x.issue })),
    createdProductIds: created.map((p) => p.publicId),
    createdAt: i.createdAt.toISOString(),
  };
}

// ---- PRD-15 -------------------------------------------------------------------------------------------------------

async function activeCategory(categoryId: string) {
  const c = await db().category.findUnique({ where: { id: categoryId }, include: { attributes: { orderBy: { position: "asc" } } } });
  if (!c || c.status !== "active") throw validationFailed([{ path: "categoryId", code: "invalid_category", message: "Pick an active category." }]);
  return c;
}

export async function productImportTemplate(categoryId: string): Promise<string> {
  const c = await activeCategory(categoryId);
  const header = [...BASE_COLUMNS, ...c.attributes.map((a) => `${ATTR_PREFIX}${a.key}`)];
  return `${header.map(csvCell).join(",")}\r\n`;
}

// ---- PRD-12 -------------------------------------------------------------------------------------------------------

export async function createProductImport(ctx: SessionContext, input: z.infer<typeof productImportCreateSchema>, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "products"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  const m = supplierOf(ctx);
  const f = await db().fileObject.findFirst({
    where: { id: input.uploadId, ownerId: ctx.user.id, purpose: "product_import_csv", status: "ready", attachedId: null, deletedAt: null },
  });
  if (!f) throw validationFailed([{ path: "uploadId", code: "invalid_upload", message: "Upload the CSV file again and use the new upload." }]);
  // Imported rows go straight to review (BR-PRD-18), so the company must be allowed to submit (BR-PRD-17; 403).
  await assertSupplierMaySubmit(db(), m.companyId);
  const category = await activeCategory(input.categoryId);
  const bytes = await driverByName(f.driver).read(refOf(f));
  if (!bytes) throw validationFailed([{ path: "uploadId", code: "not_uploaded", message: "The file has not been uploaded yet." }]);

  const issues: Issue[] = [];
  const staged: Staged[] = [];
  let failure: string | null = null;
  const rows = parseCsv(new TextDecoder("utf-8").decode(bytes));
  const header = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const data = rows.slice(1);
  const attrs = new Map(category.attributes.map((a) => [a.key, a]));
  if (!header.includes("name")) failure = "The file needs a header row with a `name` column.";
  else if (data.length === 0) failure = "The file has no product rows.";
  else if (data.length > MAX_IMPORT_ROWS) failure = `Import at most ${MAX_IMPORT_ROWS} products per file (this file has ${data.length}).`;
  const unknownCols = header.filter((h) => h && !(BASE_COLUMNS as readonly string[]).includes(h) && !h.startsWith(ATTR_PREFIX));

  if (!failure) {
    const skus = new Set<string>();
    const imagesUsed = new Set<string>();
    for (const [i, cellsArr] of data.entries()) {
      const rowNo = i + 1;
      const cells: Record<string, string> = {};
      header.forEach((h, j) => (cells[h] = (cellsArr[j] ?? "").trim()));
      const label = cells.name || null;
      const err = (field: string, issue: string) => issues.push({ row: rowNo, product: label, field, issue, severity: "error" });
      const { input: raw, issues: convIssues } = rowToInput(cells, attrs);
      convIssues.forEach((x) => err(x.field, x.issue));
      if (!cells.name) err("name", "Enter a product name.");
      const sku = cells.sku || null;
      if (sku && sku.length > 64) err("sku", "Use at most 64 characters.");
      if (sku && skus.has(sku.toLowerCase())) err("sku", "This SKU appears twice in the file.");
      if (sku) skus.add(sku.toLowerCase());
      // One upload is one product image: a file used on two rows would end up attached to the first product only.
      const rowImages = ((raw.images as { uploadId: string }[] | undefined) ?? []).map((x) => x.uploadId);
      if (rowImages.some((id) => imagesUsed.has(id))) err("images", "An image is used on another row. Upload a separate copy for each product.");
      rowImages.forEach((id) => imagesUsed.add(id));
      if (issues.some((x) => x.row === rowNo)) continue;
      const parsed = fieldsSchema.safeParse(raw);
      if (!parsed.success) {
        for (const iss of parsed.error.issues) err(fieldToColumn(iss.path.map(String).join(".")), iss.message);
        continue;
      }
      const state = applyInput(emptyState(parsed.data.name!, category.id), parsed.data);
      try {
        await validateDraft(db(), state, { supplierId: m.companyId, userId: ctx.user.id, productId: null, touched: new Set(Object.keys(parsed.data).concat("categoryId")) });
      } catch (e) {
        if (e instanceof ApiError && e.code === "VALIDATION_FAILED") {
          for (const iss of e.details?.issues ?? []) err(fieldToColumn(iss.path), iss.message);
          continue;
        }
        throw e;
      }
      // BR-PRD-18: the row must pass the full submit validation (PRD-05) to be imported into Pending Review.
      try {
        await validateForSubmit(db(), state);
      } catch (e) {
        if (e instanceof ApiError && e.code === "VALIDATION_FAILED") {
          for (const iss of e.details?.issues ?? []) err(fieldToColumn(iss.path), iss.message);
          continue;
        }
        throw e;
      }
      staged.push({ row: rowNo, sku, state });
    }
  }
  for (const col of unknownCols) issues.push({ row: 0, product: null, field: col, issue: "Unknown column; it was ignored.", severity: "warning" });
  if (failure) issues.unshift({ row: 0, product: null, field: "file", issue: failure, severity: "error" });

  const status = failure || staged.length === 0 ? "failed" : "validated";
  const row = await db().$transaction(async (tx) => {
    const created = await tx.productImport.create({
      data: {
        supplierId: m.companyId,
        uploadedById: ctx.user.id,
        fileObjectId: f.id,
        fileName: f.originalName ?? "products.csv",
        status,
        rowCount: failure ? 0 : data.length,
        validCount: staged.length,
        errorCount: issues.filter((x) => x.severity === "error").length,
        warningCount: issues.filter((x) => x.severity === "warning").length,
        issues: issues as unknown as Prisma.InputJsonValue,
        stagedRows: staged.length ? ({ categoryId: category.id, rows: staged } as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        validatedAt: now(),
        failureReason: failure ?? (staged.length === 0 ? "No valid rows." : null),
      },
    });
    const r = await tx.fileObject.updateMany({
      where: { id: f.id, attachedId: null, status: "ready" },
      data: { attachedType: IMPORT_ATTACH_TYPE, attachedId: created.id, status: "attached" },
    });
    if (r.count !== 1) throw validationFailed([{ path: "uploadId", code: "invalid_upload", message: "This upload was already used." }]);
    await audit(tx, {
      actor: actorOf(ctx, "supplier"),
      action: "product_import.created",
      entityType: "ProductImport",
      entityId: created.id,
      after: { status, rows: created.rowCount, valid: created.validCount, errors: created.errorCount, categoryId: category.id },
      meta,
    });
    return created;
  });
  return importDto(row);
}

// ---- PRD-13 / PRD-14 ----------------------------------------------------------------------------------------------

async function loadImport(ctx: SessionContext, id: string): Promise<ImportRow> {
  const m = supplierOf(ctx);
  const i = await db().productImport.findFirst({ where: { id, supplierId: m.companyId } });
  if (!i) throw notFound("Import");
  return i;
}

export async function getProductImport(ctx: SessionContext, id: string) {
  return importDto(await loadImport(ctx, id));
}

export async function commitProductImport(ctx: SessionContext, id: string, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "products"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  const m = supplierOf(ctx);
  const i = await loadImport(ctx, id);
  const row = await db().$transaction(
    async (tx) => {
      await transition(tx, {
        entity: "product_import",
        entityId: i.id,
        from: i.status,
        to: "completed",
        action: "commit",
        actor: actorOf(ctx, "supplier"),
        meta,
      });
      const claimed = await tx.productImport.updateMany({
        where: { id: i.id, status: "validated" },
        data: { status: "completed", committedAt: now(), completedAt: now() },
      });
      if (claimed.count !== 1) throw conflict("invalid_state_transition", "This import was already committed.", { currentStatus: "completed" });
      const stagedRows = (i.stagedRows ?? { rows: [] }) as unknown as { categoryId: string; rows: Staged[] };
      const created: string[] = [];
      for (const s of stagedRows.rows) {
        // Uploads may have been used elsewhere since validation: re-check them (422 rolls the whole commit back).
        await validateDraft(tx, s.state, { supplierId: m.companyId, userId: ctx.user.id, productId: null, touched: new Set(["images", "categoryId"]) });
        const p = await createDraft(tx, ctx, m.companyId, s.state, meta, {
          productImportId: i.id,
          sku: s.sku,
          metadata: { productImportId: i.id, row: s.row },
        });
        // BR-PRD-18: straight to Pending Review via PRD-05 (status machine, audit, flag-rule hits, queue entry).
        await submitInTx(tx, ctx, p, meta);
        created.push(p.publicId);
      }
      return tx.productImport.update({
        where: { id: i.id },
        data: { importedCount: created.length, stagedRows: Prisma.DbNull },
      });
    },
    { timeout: 120_000 },
  );
  return importDto(row);
}
