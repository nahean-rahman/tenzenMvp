// Backend package A (T5-09): STL-10 Finance report export (06 §11, BR-FIN-10; WF-071 / WF-099 / WF-100). `settlements`
// (created in the range), `clearances` (payments cleared in the range), `invoices` (issued in the range); CSV or XLSX,
// at most 366 days and 50,000 rows (422), amounts in minor units with a currency column, masked amounts as empty cells
// (BR-FIN-11). The export itself is audited (`finance.exported`).
import type { Prisma } from "@tenzen/db";
import { audit, actorOf, type RequestMeta } from "../../audit";
import { db } from "../../db";
import { mayViewStaffFinanceAmounts } from "../finance-access";
import { EXPORT_BATCH_ROWS, pagedCsvStream } from "../csv-stream";
import { csvCell } from "../verification-review";
import { iso, supplierName, utcDay, type Ctx } from "./common";
import { EXPORT_MAX_ROWS, exportRange, limitReached } from "./supplier-finance";
import { chunkStream, deflatedZipChunks, type StreamedZipEntry } from "../zip-stream";

export interface FinanceReportQuery {
  report: "settlements" | "clearances" | "invoices";
  from: string;
  to: string;
  format: "csv" | "xlsx";
}

type Range = { gte: Date; lt: Date };
type Amount = (v: bigint) => string;

/** One report: its header, row count, keyset pages in export order and the cells of a row. */
interface ReportSpec<T> {
  header: string[];
  count: () => Promise<number>;
  page: (after: T | null, take: number) => Promise<T[]>;
  cells: (r: T) => string[];
}

/** Rows strictly after `after` in (`field` ASC, id ASC) order. */
const after = <F extends string>(field: F, a: { id: string } & { [K in F]: Date | null }) => ({
  OR: [{ [field]: { gt: a[field] } }, { [field]: a[field], id: { gt: a.id } }],
});

const settlementSelect = {
  id: true,
  publicId: true,
  status: true,
  currency: true,
  grossMinor: true,
  feesMinor: true,
  netMinor: true,
  netUsdMinor: true,
  requiresSecondApproval: true,
  payoutReference: true,
  paidAt: true,
  createdAt: true,
  periodStart: true,
  periodEnd: true,
  supplier: { select: { publicId: true, legalName: true, brandName: true } },
} satisfies Prisma.SettlementSelect;

function settlementsSpec(range: Range, amt: Amount): ReportSpec<Prisma.SettlementGetPayload<{ select: typeof settlementSelect }>> {
  const where: Prisma.SettlementWhereInput = { createdAt: range };
  return {
    header: ["settlement_id", "supplier_id", "supplier", "status", "period_start", "period_end", "currency", "gross_minor", "fees_minor", "net_minor", "net_usd_minor", "two_person", "payout_reference", "paid_at", "created_at"],
    count: () => db().settlement.count({ where }),
    page: (a, take) =>
      db().settlement.findMany({
        where: a ? { AND: [where, after("createdAt", a)] } : where,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take,
        select: settlementSelect,
      }),
    cells: (s) => [
      s.publicId,
      s.supplier.publicId,
      supplierName(s.supplier),
      s.status,
      utcDay(s.periodStart),
      utcDay(s.periodEnd),
      s.currency,
      amt(s.grossMinor),
      amt(s.feesMinor),
      amt(s.netMinor),
      amt(s.netUsdMinor),
      s.requiresSecondApproval ? "yes" : "no",
      s.payoutReference ?? "",
      iso(s.paidAt) ?? "",
      s.createdAt.toISOString(),
    ],
  };
}

const partiesSelect = {
  publicId: true,
  buyerCompany: { select: { publicId: true, name: true } },
  supplier: { select: { publicId: true, legalName: true, brandName: true } },
} satisfies Prisma.OrderSelect;

const clearanceSelect = {
  id: true,
  status: true,
  amountMinor: true,
  currency: true,
  clearedAt: true,
  receivedAt: true,
  clearedBy: { select: { name: true } },
  order: { select: partiesSelect },
} satisfies Prisma.PaymentSelect;

function clearancesSpec(range: Range, amt: Amount): ReportSpec<Prisma.PaymentGetPayload<{ select: typeof clearanceSelect }>> {
  const where: Prisma.PaymentWhereInput = { clearedAt: range, order: { deletedAt: null } };
  return {
    header: ["payment_id", "order_id", "buyer_id", "buyer", "supplier_id", "supplier", "status", "amount_minor", "currency", "receipt_recorded", "cleared_at", "cleared_by"],
    count: () => db().payment.count({ where }),
    page: (a, take) =>
      db().payment.findMany({
        where: a ? { AND: [where, after("clearedAt", a)] } : where,
        orderBy: [{ clearedAt: "asc" }, { id: "asc" }],
        take,
        select: clearanceSelect,
      }),
    cells: (p) => [
      p.id,
      p.order.publicId,
      p.order.buyerCompany.publicId,
      p.order.buyerCompany.name,
      p.order.supplier.publicId,
      supplierName(p.order.supplier),
      p.status,
      amt(p.amountMinor),
      p.currency,
      p.receivedAt ? "yes" : "no",
      iso(p.clearedAt) ?? "",
      p.clearedBy?.name ?? "",
    ],
  };
}

const invoiceSelect = {
  id: true,
  publicId: true,
  type: true,
  number: true,
  amountMinor: true,
  currency: true,
  issuedAt: true,
  order: { select: partiesSelect },
} satisfies Prisma.InvoiceSelect;

function invoicesSpec(range: Range, amt: Amount): ReportSpec<Prisma.InvoiceGetPayload<{ select: typeof invoiceSelect }>> {
  const where: Prisma.InvoiceWhereInput = { issuedAt: range, order: { deletedAt: null } };
  return {
    header: ["invoice_id", "type", "number", "order_id", "buyer_id", "buyer", "supplier_id", "supplier", "amount_minor", "currency", "issued_at"],
    count: () => db().invoice.count({ where }),
    page: (a, take) =>
      db().invoice.findMany({
        where: a ? { AND: [where, after("issuedAt", a)] } : where,
        orderBy: [{ issuedAt: "asc" }, { id: "asc" }],
        take,
        select: invoiceSelect,
      }),
    cells: (i) => [
      i.publicId,
      i.type,
      i.number,
      i.order.publicId,
      i.order.buyerCompany.publicId,
      i.order.buyerCompany.name,
      i.order.supplier.publicId,
      supplierName(i.order.supplier),
      amt(i.amountMinor),
      i.currency,
      i.issuedAt.toISOString(),
    ],
  };
}

export interface FinanceReportFile {
  /** Streamed in keyset pages: CSV (M6 T6-07) and XLSX (T6-22). */
  body: ReadableStream<Uint8Array>;
  fileName: string;
  contentType: string;
}

/**
 * STL-10. The range (366 days) and row limit (50,000) are checked and the export is audited before the response
 * starts, so every refusal is a JSON error. Both formats are streamed in keyset pages: CSV since T6-07 (KNOWN_ISSUES
 * M5 "exports still buffered"), XLSX since T6-22 (performance P1: a deflated zip with data descriptors, so no entry
 * size or CRC is needed up front; the sheet XML is written page by page).
 */
export async function exportFinanceReport(
  ctx: Ctx,
  q: FinanceReportQuery,
  meta: RequestMeta,
  opts: { batchRows?: number } = {},
): Promise<FinanceReportFile> {
  const range = exportRange(q.from, q.to);
  const visible = mayViewStaffFinanceAmounts(ctx);
  const amt: Amount = (v) => (visible ? v.toString() : "");
  const run = { ctx, q, meta, visible, batchRows: opts.batchRows };
  if (q.report === "settlements") return finish(settlementsSpec(range, amt), run);
  if (q.report === "clearances") return finish(clearancesSpec(range, amt), run);
  return finish(invoicesSpec(range, amt), run);
}

async function finish<T>(
  spec: ReportSpec<T>,
  r: { ctx: Ctx; q: FinanceReportQuery; meta: RequestMeta; visible: boolean; batchRows?: number },
): Promise<FinanceReportFile> {
  const { q } = r;
  const total = await spec.count();
  if (total > EXPORT_MAX_ROWS) throw limitReached();
  const base = `tenzen-${q.report}-${q.from}-${q.to}`;
  const auditExport = () =>
    audit(db(), {
      actor: actorOf(r.ctx),
      action: "finance.exported",
      entityType: "FinanceReport",
      entityPublicId: q.report,
      metadata: { report: q.report, from: q.from, to: q.to, format: q.format, rowCount: total, masked: !r.visible },
      meta: r.meta,
    });
  if (q.format === "xlsx") {
    // The first page is read before the response starts (a database error is still a JSON error), like the CSV.
    const batch = Math.max(1, Math.min(r.batchRows ?? EXPORT_BATCH_ROWS, EXPORT_BATCH_ROWS));
    const first = total > 0 ? await spec.page(null, Math.min(batch, total)) : [];
    await auditExport();
    async function* batches(): AsyncGenerator<string[][]> {
      yield [spec.header];
      let rows = first;
      let sent = 0;
      while (sent < total) {
        const take = rows.slice(0, total - sent);
        if (!take.length) return;
        yield take.map(spec.cells);
        sent += take.length;
        if (sent >= total) return;
        rows = await spec.page(take[take.length - 1]!, Math.min(batch, total - sent));
      }
    }
    return { body: chunkStream(xlsxChunks(batches(), q.report)), fileName: `${base}.xlsx`, contentType: XLSX_TYPE };
  }
  const body = await pagedCsvStream({
    header: spec.header,
    total,
    page: spec.page,
    lines: (rows) => rows.map((row) => spec.cells(row).map(csvCell).join(",")),
    batchRows: r.batchRows,
  });
  await auditExport();
  return { body, fileName: `${base}.csv`, contentType: "text/csv; charset=utf-8" };
}

// ---- XLSX (one sheet, inline strings; streamed deflated zip, zip-stream.ts) ----------------------------------------------
export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const xmlEscape = (s: string) =>
  // eslint-disable-next-line no-control-regex
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function columnName(i: number): string {
  let n = i + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

const enc = (s: string) => new TextEncoder().encode(s);

/** The XML of rows `from + 1 …` of the sheet (1-based row numbers, inline strings). */
function sheetRowsXml(rows: readonly (readonly string[])[], from: number): string {
  return rows
    .map(
      (r, i) =>
        `<row r="${from + i + 1}">${r
          .map((v, ci) => `<c r="${columnName(ci)}${from + i + 1}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(v)}</t></is></c>`)
          .join("")}</row>`,
    )
    .join("");
}

/**
 * A minimal Office Open XML workbook (one worksheet of inline strings), streamed: `batches` are the sheet's rows in
 * order (the header first), read only as the consumer pulls. Values starting with = + - @ stay text (never a formula).
 */
export async function* xlsxChunks(batches: AsyncIterable<readonly (readonly string[])[]> | Iterable<readonly (readonly string[])[]>, sheetName: string): AsyncGenerator<Buffer> {
  const at = new Date(Date.UTC(2026, 0, 1));
  const name = xmlEscape(sheetName.slice(0, 31));
  const part = (n: string, xml: string): StreamedZipEntry => ({ name: n, at, data: [enc(xml)] });
  async function* sheet(): AsyncGenerator<Uint8Array> {
    yield enc(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`);
    let n = 0;
    for await (const rows of batches) {
      if (!rows.length) continue;
      yield enc(sheetRowsXml(rows, n));
      n += rows.length;
    }
    yield enc(`</sheetData></worksheet>`);
  }
  yield* deflatedZipChunks([
    part(
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    ),
    part(
      "_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    part(
      "xl/workbook.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    part(
      "xl/_rels/workbook.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    ),
    { name: "xl/worksheets/sheet1.xml", at, data: sheet() },
  ]);
}

/** The whole workbook in one Buffer (unit tests and small callers); the export itself streams `xlsxChunks`. */
export async function xlsx(rows: readonly (readonly string[])[], sheetName: string): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const c of xlsxChunks([rows], sheetName)) parts.push(c);
  return Buffer.concat(parts);
}
