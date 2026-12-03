// Backend package A (T5-09): STL-10 Finance report export (06 §11, BR-FIN-10; WF-071 / WF-099 / WF-100). `settlements`
// (created in the range), `clearances` (payments cleared in the range), `invoices` (issued in the range); CSV or XLSX,
// at most 366 days and 50,000 rows (422), amounts in minor units with a currency column, masked amounts as empty cells
// (BR-FIN-11). The export itself is audited (`finance.exported`).
import { audit, actorOf, type RequestMeta } from "../../audit";
import { db } from "../../db";
import { mayViewStaffFinanceAmounts } from "../finance-access";
import { buildZip } from "../order-documents";
import { toCsv } from "../verification-review";
import { iso, supplierName, utcDay, type Ctx } from "./common";
import { EXPORT_MAX_ROWS, exportRange, limitReached } from "./supplier-finance";

export interface FinanceReportQuery {
  report: "settlements" | "clearances" | "invoices";
  from: string;
  to: string;
  format: "csv" | "xlsx";
}

export async function exportFinanceReport(ctx: Ctx, q: FinanceReportQuery, meta: RequestMeta) {
  const range = exportRange(q.from, q.to);
  const visible = mayViewStaffFinanceAmounts(ctx);
  const amt = (v: bigint) => (visible ? v.toString() : "");
  const client = db();
  let rows: string[][];
  if (q.report === "settlements") {
    const data = await client.settlement.findMany({
      where: { createdAt: range },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
      select: {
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
      },
    });
    if (data.length > EXPORT_MAX_ROWS) throw limitReached();
    rows = [
      ["settlement_id", "supplier_id", "supplier", "status", "period_start", "period_end", "currency", "gross_minor", "fees_minor", "net_minor", "net_usd_minor", "two_person", "payout_reference", "paid_at", "created_at"],
      ...data.map((s) => [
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
      ]),
    ];
  } else if (q.report === "clearances") {
    const data = await client.payment.findMany({
      where: { clearedAt: range, order: { deletedAt: null } },
      orderBy: [{ clearedAt: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
      select: {
        id: true,
        status: true,
        amountMinor: true,
        currency: true,
        clearedAt: true,
        receivedAt: true,
        clearedBy: { select: { name: true } },
        order: { select: { publicId: true, buyerCompany: { select: { publicId: true, name: true } }, supplier: { select: { publicId: true, legalName: true, brandName: true } } } },
      },
    });
    if (data.length > EXPORT_MAX_ROWS) throw limitReached();
    rows = [
      ["payment_id", "order_id", "buyer_id", "buyer", "supplier_id", "supplier", "status", "amount_minor", "currency", "receipt_recorded", "cleared_at", "cleared_by"],
      ...data.map((p) => [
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
      ]),
    ];
  } else {
    const data = await client.invoice.findMany({
      where: { issuedAt: range, order: { deletedAt: null } },
      orderBy: [{ issuedAt: "asc" }, { id: "asc" }],
      take: EXPORT_MAX_ROWS + 1,
      select: {
        publicId: true,
        type: true,
        number: true,
        amountMinor: true,
        currency: true,
        issuedAt: true,
        order: { select: { publicId: true, buyerCompany: { select: { publicId: true, name: true } }, supplier: { select: { publicId: true, legalName: true, brandName: true } } } },
      },
    });
    if (data.length > EXPORT_MAX_ROWS) throw limitReached();
    rows = [
      ["invoice_id", "type", "number", "order_id", "buyer_id", "buyer", "supplier_id", "supplier", "amount_minor", "currency", "issued_at"],
      ...data.map((i) => [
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
      ]),
    ];
  }
  await audit(client, {
    actor: actorOf(ctx),
    action: "finance.exported",
    entityType: "FinanceReport",
    entityPublicId: q.report,
    metadata: { report: q.report, from: q.from, to: q.to, format: q.format, rowCount: rows.length - 1, masked: !visible },
    meta,
  });
  const base = `tenzen-${q.report}-${q.from}-${q.to}`;
  if (q.format === "xlsx") return { body: new Uint8Array(await xlsx(rows, q.report)) as Uint8Array<ArrayBuffer>, fileName: `${base}.xlsx`, contentType: XLSX_TYPE };
  return { body: toCsv(rows), fileName: `${base}.csv`, contentType: "text/csv; charset=utf-8" };
}

// ---- XLSX (one sheet, inline strings; stored zip via order-documents `buildZip`) ---------------------------------------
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

/** A minimal Office Open XML workbook (one worksheet of inline strings). Values starting with = + - @ stay text. */
export async function xlsx(rows: readonly (readonly string[])[], sheetName: string): Promise<Buffer> {
  const at = new Date(Date.UTC(2026, 0, 1));
  const sheetRows = rows
    .map(
      (r, ri) =>
        `<row r="${ri + 1}">${r
          .map((v, ci) => `<c r="${columnName(ci)}${ri + 1}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(v)}</t></is></c>`)
          .join("")}</row>`,
    )
    .join("");
  const enc = (s: string) => new TextEncoder().encode(s);
  const name = xmlEscape(sheetName.slice(0, 31));
  return buildZip([
    {
      name: "[Content_Types].xml",
      at,
      data: enc(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
      ),
    },
    {
      name: "_rels/.rels",
      at,
      data: enc(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
    },
    {
      name: "xl/workbook.xml",
      at,
      data: enc(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      at,
      data: enc(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      ),
    },
    {
      name: "xl/worksheets/sheet1.xml",
      at,
      data: enc(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`,
      ),
    },
  ]);
}
