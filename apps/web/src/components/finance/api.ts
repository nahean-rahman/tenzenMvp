"use client";
// Browser client for the M5 finance screens (T5-15): WF-099 / WF-071 `/admin/finance` (PAY-01…09, STL-01…07, STL-10),
// `/admin/finance/exceptions` (STL-09), WF-100 / WF-101 invoices (INV-01…04), WF-102 settlements (STL-01…07), WF-103
// `/admin/settings/currency` (FX-02, FX-03), WF-053 / WF-054 `/supplier/finance/**` (SFIN-01…05, INV-07/08) and WF-028
// `/buyer/invoices` (INV-05, INV-06, INV-09). Mirrors docs/api/openapi.yaml; response types are the strict contract
// schemas of @tenzen/shared (z.infer), request bodies their input types. Same-origin, cookie session. Never throws:
// callers render the loading / error / permission / session-expired states from the result.
import type {
  AdminFxRates,
  AdminInvoice,
  AdminOrder,
  AdminPayment,
  AdminPaymentDetail,
  AdminPaymentPage,
  AdminSettlement,
  AdminSettlementPage,
  BankLine,
  BankLineMatchRequestInput,
  BankLinePage,
  BankLineStatus,
  BankLineUnmatchRequestInput,
  BankStatementImport,
  BankStatementImportRequestInput,
  ClearanceQueuePage,
  ClearPaymentResult,
  Currency,
  FinanceDashboard,
  FinanceExceptionKind,
  FinanceExceptionPage,
  InvoiceCreateInput,
  InvoicePage,
  InvoiceSummary,
  InvoiceType,
  LedgerAdjustment,
  LedgerAdjustmentCreateInput,
  LedgerAdjustmentPage,
  PaymentCloseRequestInput,
  PaymentInstalmentCreateInput,
  PaymentReceiptPage,
  PaymentStatus,
  RecordReceiptRequestInput,
  RecordRefundRequestInput,
  SettlementCreateInput,
  SettlementReconcileRequestInput,
  SettlementStatus,
  SupplierFinanceSummary,
  SupplierPaymentRow,
  SupplierSettlement,
  SupplierSettlementSummary,
  UploadPurpose,
} from "@tenzen/shared";
import type { UploadContext } from "@tenzen/ui";
import type { ApiFailure, ApiResult, FieldIssue } from "@/components/shell/api-failure";
import { SESSION_EXPIRED_EVENT } from "@/components/shell/client-api";
import { uploadFile as uploadViaIntent } from "@/components/supplier/api";

export type { ApiFailure, ApiResult };
export type {
  AdminFxRates,
  AdminInvoice,
  AdminPayment,
  AdminPaymentDetail,
  AdminSettlement,
  BankLine,
  ClearanceQueuePage,
  FinanceDashboard,
  LedgerAdjustment,
  FinanceExceptionKind,
  FinanceExceptionPage,
  InvoicePage,
  InvoiceSummary,
  InvoiceType,
  PaymentStatus,
  SettlementStatus,
  SupplierFinanceSummary,
};

export type MoneyJson = { amountMinor: number; currency: Currency };

// ---- Supplier views that may arrive masked -------------------------------------------------------------------------
// T5-13 makes the supplier finance amounts nullable with a `masked` flag (BR-FIN-11 during a staff view-as session,
// CTO D13). These widened types accept both the current and the consolidated contract, so the screens render "Hidden"
// or "—" instead of failing when an amount is null.
export type SupplierPaymentRowView = Omit<SupplierPaymentRow, "amount"> & {
  amount: MoneyJson | null;
  masked?: boolean;
};
export type SupplierSettlementSummaryView = Omit<SupplierSettlementSummary, "gross" | "net"> & {
  gross: MoneyJson | null;
  net: MoneyJson | null;
  masked?: boolean;
};
export type SupplierSettlementView = Omit<SupplierSettlement, "gross" | "net" | "items"> & {
  gross: MoneyJson | null;
  net: MoneyJson | null;
  masked?: boolean;
  items: (Omit<SupplierSettlement["items"][number], "gross" | "net"> & {
    gross: MoneyJson | null;
    net: MoneyJson | null;
  })[];
};
export type SupplierFinanceTileView = {
  count: number;
  totals: MoneyJson[] | null;
  masked?: boolean;
};
export type SupplierFinanceSummaryView = Omit<
  SupplierFinanceSummary,
  "pendingClearance" | "cleared30d" | "settledYtd" | "exceptions"
> & {
  pendingClearance: SupplierFinanceTileView;
  cleared30d: SupplierFinanceTileView;
  settledYtd: SupplierFinanceTileView;
  exceptions: SupplierFinanceTileView;
  masked?: boolean;
};
export type Page<T> = { items: T[]; nextCursor: string | null };

type Json = Record<string, unknown>;
type QueryValue = string | number | boolean | null | undefined | readonly string[];

/** Query string with repeatable keys (`status=a&status=b`); empty values are left out. */
export function query(q: Record<string, QueryValue>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) for (const x of v as readonly string[]) p.append(k, x);
    else p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

function networkFailure(): ApiFailure {
  return {
    ok: false,
    status: 0,
    code: null,
    reason: null,
    message: null,
    issues: [],
    requestId: null,
    details: {},
  };
}

/** Reads the `{ error }` envelope of a failed response and raises the session-expired event (spec 10). */
async function toFailure(res: Response): Promise<ApiFailure> {
  let json: Json | null = null;
  try {
    const text = await res.text();
    json = text ? (JSON.parse(text) as Json) : null;
  } catch {
    json = null;
  }
  const err = (json?.error ?? null) as {
    code?: string;
    message?: string;
    requestId?: string;
    details?: Json;
  } | null;
  const details = err?.details ?? {};
  const reason = typeof details.reason === "string" ? details.reason : null;
  if (
    typeof window !== "undefined" &&
    (res.status === 401 || (res.status === 403 && reason === "session_idle_timeout"))
  ) {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  return {
    ok: false,
    status: res.status,
    code: err?.code ?? null,
    reason,
    message: err?.message ?? null,
    issues: Array.isArray(details.issues) ? (details.issues as FieldIssue[]) : [],
    requestId: err?.requestId ?? res.headers.get("x-request-id"),
    details,
  };
}

async function request<T>(
  path: string,
  init: { method?: "GET" | "POST" | "PUT"; body?: unknown; idempotent?: boolean } = {},
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        accept: "application/json",
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(init.idempotent ? { "idempotency-key": crypto.randomUUID() } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    return networkFailure();
  }
  if (!res.ok) return toFailure(res);
  try {
    const text = await res.text();
    return { ok: true, data: (text ? JSON.parse(text) : null) as T };
  } catch {
    return { ok: true, data: null as T };
  }
}

/** File name from `Content-Disposition` (`attachment; filename="x.csv"`), else the fallback. */
export function fileNameFrom(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      /* fall through */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1]?.trim() || fallback;
}

/**
 * Downloads a CSV / XLSX export (STL-10, SFIN-05) through fetch so a 403 / 422 / 429 shows inline instead of a raw
 * JSON page, then hands the file to the browser. Returns null on success.
 */
export async function downloadExport(
  path: string,
  fallbackName: string,
): Promise<ApiFailure | null> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: "same-origin", cache: "no-store" });
  } catch {
    return networkFailure();
  }
  if (!res.ok) return toFailure(res);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileNameFrom(res.headers.get("content-disposition"), fallbackName);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return null;
}

/** Uploads an invoice PDF (`invoice_document`, D15) through UPL-01/02 and returns the upload id. */
export const uploadInvoiceFile = (file: File, ctx: UploadContext) =>
  uploadViaIntent(file, "invoice_document" satisfies UploadPurpose, ctx, null);

const enc = encodeURIComponent;
const FIN = "/api/v1/admin/finance";

// ---- Admin: dashboard and payments (PAY) ----------------------------------------------------------------------------

/** PAY-01 */
export const getFinanceDashboard = (months = 12) =>
  request<FinanceDashboard>(`${FIN}/dashboard${query({ months })}`);

export interface PaymentsQuery {
  status?: readonly PaymentStatus[];
  supplierId?: string;
  currency?: Currency;
  eligible?: boolean;
  held?: boolean;
  sort?: "eligible_at_asc" | "created_desc" | "amount_desc";
  q?: string;
  cursor?: string;
  limit?: number;
}
/** PAY-02 */
export const listPayments = (q: PaymentsQuery) =>
  request<AdminPaymentPage>(`${FIN}/payments${query({ ...q })}`);
/** PAY-09 */
export const getPayment = (id: string) => request<AdminPaymentDetail>(`${FIN}/payments/${enc(id)}`);

export type ClearanceView = "all" | "eligible" | "upcoming" | "blocked";
/** PAY-04 */
export const listClearanceQueue = (q: {
  view: ClearanceView;
  supplierId?: string;
  currency?: Currency;
  q?: string;
  cursor?: string;
  limit?: number;
}) => request<ClearanceQueuePage>(`${FIN}/clearance-queue${query({ ...q })}`);

const payPath = (id: string, action: string) => `${FIN}/payments/${enc(id)}/${action}`;
/** PAY-03 */
export const recordReceived = (id: string, body: RecordReceiptRequestInput) =>
  request<AdminPayment>(payPath(id, "record-received"), { body });
/** PAY-05 */
export const clearPayment = (id: string, body: { note?: string }) =>
  request<ClearPaymentResult>(payPath(id, "clear"), { body, idempotent: true });
/** PAY-06 */
export const holdPayment = (id: string, body: { reason: string }) =>
  request<AdminPayment>(payPath(id, "hold"), { body });
/** PAY-07 */
export const releasePayment = (id: string, body: { note?: string }) =>
  request<AdminPayment>(payPath(id, "release"), { body });
/** PAY-08 */
export const recordRefund = (id: string, body: RecordRefundRequestInput) =>
  request<AdminPayment>(payPath(id, "record-refund"), { body, idempotent: true });

// ---- Admin: settlements (STL) ---------------------------------------------------------------------------------------

export interface SettlementsQuery {
  status?: readonly SettlementStatus[];
  supplierId?: string;
  currency?: Currency;
  awaitingSecondApproval?: boolean;
  createdFrom?: string;
  createdTo?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}
/** STL-01 */
export const listSettlements = (q: SettlementsQuery) =>
  request<AdminSettlementPage>(`${FIN}/settlements${query({ ...q })}`);
/** STL-02 */
export const createSettlement = (body: SettlementCreateInput) =>
  request<AdminSettlement>(`${FIN}/settlements`, { body, idempotent: true });
/** STL-03 */
export const getSettlement = (id: string) =>
  request<AdminSettlement>(`${FIN}/settlements/${enc(id)}`);
const stlPath = (id: string, action: string) => `${FIN}/settlements/${enc(id)}/${action}`;
/** STL-04 */
export const approveSettlement = (id: string, body: { note?: string }) =>
  request<AdminSettlement>(stlPath(id, "approve"), { body });
/** STL-05 */
export const markSettlementPaid = (id: string, body: { reference: string; paidAt?: string }) =>
  request<AdminSettlement>(stlPath(id, "mark-paid"), { body });
/** STL-06 */
export const markSettlementFailed = (id: string, body: { reason: string }) =>
  request<AdminSettlement>(stlPath(id, "mark-failed"), { body });
/** STL-07 */
export const retrySettlement = (id: string, body: { note?: string }) =>
  request<AdminSettlement>(stlPath(id, "retry"), { body });

/** STL-09 */
export const listExceptions = (q: {
  kind?: readonly FinanceExceptionKind[];
  supplierId?: string;
  cursor?: string;
  limit?: number;
}) => request<FinanceExceptionPage>(`${FIN}/exceptions${query({ ...q })}`);

export type ExportReport = "settlements" | "clearances" | "invoices";
/** STL-10 (download path). */
export const financeExportPath = (q: {
  report: ExportReport;
  from: string;
  to: string;
  format: "csv" | "xlsx";
}) => `${FIN}/reports/export${query({ ...q })}`;

// ---- Admin: invoices (INV) ------------------------------------------------------------------------------------------

export interface AdminInvoicesQuery {
  type?: InvoiceType;
  orderId?: string;
  supplierId?: string;
  buyerId?: string;
  issuedFrom?: string;
  issuedTo?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}
/** INV-01 */
export const listAdminInvoices = (q: AdminInvoicesQuery) =>
  request<InvoicePage>(`${FIN}/invoices${query({ ...q })}`);
/** INV-04 */
export const createInvoice = (body: InvoiceCreateInput) =>
  request<AdminInvoice>(`${FIN}/invoices`, { body, idempotent: true });
/** INV-02 */
export const getAdminInvoice = (id: string) => request<AdminInvoice>(`${FIN}/invoices/${enc(id)}`);
/** INV-03 (302 to the authorised file). */
export const adminInvoicePdfHref = (id: string) => `${FIN}/invoices/${enc(id)}/pdf`;
/** AORD-02, to offer the order's PI / CI documents when recording an invoice (INV-04 `documentId`). */
export const getAdminOrder = (id: string) => request<AdminOrder>(`/api/v1/admin/orders/${enc(id)}`);

// ---- Admin: FX (FX-02, FX-03) ---------------------------------------------------------------------------------------

/** FX-02 */
export const getFxRates = () => request<AdminFxRates>("/api/v1/admin/settings/fx-rates");
/** FX-03 */
export const setFxRate = (pair: "USD-BDT", rate: string) =>
  request<AdminFxRates>(`/api/v1/admin/settings/fx-rates/${enc(pair)}`, {
    method: "PUT",
    body: { rate },
  });

// ---- Supplier finance (SFIN, INV-07/08) -----------------------------------------------------------------------------

/** SFIN-01 */
export const getSupplierFinanceSummary = () =>
  request<SupplierFinanceSummaryView>("/api/v1/supplier/finance/summary");
/** SFIN-02 */
export const listSupplierPayments = (q: {
  status?: readonly PaymentStatus[];
  q?: string;
  cursor?: string;
  limit?: number;
}) => request<Page<SupplierPaymentRowView>>(`/api/v1/supplier/finance/payments${query({ ...q })}`);
/** SFIN-03 */
export const listSupplierSettlements = (q: {
  status?: readonly SettlementStatus[];
  cursor?: string;
  limit?: number;
}) =>
  request<Page<SupplierSettlementSummaryView>>(
    `/api/v1/supplier/finance/settlements${query({ ...q })}`,
  );
/** SFIN-04 */
export const getSupplierSettlement = (id: string) =>
  request<SupplierSettlementView>(`/api/v1/supplier/finance/settlements/${enc(id)}`);
/** SFIN-05 (FF_EXTRA_EXPORTS; download path). */
export const supplierExportPath = (q: {
  report: "payments" | "settlements";
  from: string;
  to: string;
}) => `/api/v1/supplier/finance/export${query({ ...q })}`;
/** INV-07 */
export const listSupplierInvoices = (q: {
  orderId?: string;
  type?: InvoiceType;
  q?: string;
  cursor?: string;
  limit?: number;
}) => request<InvoicePage>(`/api/v1/supplier/invoices${query({ ...q })}`);
/** INV-08 */
export const supplierInvoicePdfHref = (id: string) => `/api/v1/supplier/invoices/${enc(id)}/pdf`;

// ---- Buyer invoices (INV-05, INV-06, INV-09) ------------------------------------------------------------------------

/** INV-05 */
export const listBuyerInvoices = (q: {
  orderId?: string;
  type?: InvoiceType;
  q?: string;
  cursor?: string;
  limit?: number;
}) => request<InvoicePage>(`/api/v1/buyer/invoices${query({ ...q })}`);
/** INV-06 */
export const buyerInvoicePdfHref = (id: string) => `/api/v1/buyer/invoices/${enc(id)}/pdf`;
/** INV-09 (FF_PAYMENT_RECEIPTS) */
export const listBuyerReceipts = (q: { orderId?: string; cursor?: string; limit?: number }) =>
  request<PaymentReceiptPage>(`/api/v1/buyer/payment-receipts${query({ ...q })}`);

// ---- D-31 (B-13, B-18, B-97): instalments, closing, adjustments, bank reconciliation ----------------------------------

/** PAY-10 (FF_PAYMENT_INSTALMENTS) */
export const addInstalment = (id: string, body: PaymentInstalmentCreateInput) =>
  request<AdminPayment>(payPath(id, "instalments"), { body, idempotent: true });
/** PAY-11 (FF_REFUND_OUTCOMES) */
export const closePayment = (id: string, body: PaymentCloseRequestInput) =>
  request<AdminPayment>(payPath(id, "close"), { body, idempotent: true });
/** STL-08 (FF_BANK_RECONCILIATION) */
export const reconcileSettlement = (id: string, body: SettlementReconcileRequestInput) =>
  request<AdminSettlement>(stlPath(id, "reconcile"), { body });
/** STL-11 */
export const listAdjustments = (q: { supplierId?: string; cursor?: string; limit?: number }) =>
  request<LedgerAdjustmentPage>(`${FIN}/adjustments${query({ ...q })}`);
/** STL-12 */
export const postAdjustment = (body: LedgerAdjustmentCreateInput) =>
  request<LedgerAdjustment>(`${FIN}/adjustments`, { body, idempotent: true });
/** STL-13 */
export const importBankStatement = (body: BankStatementImportRequestInput) =>
  request<BankStatementImport>(`${FIN}/bank-statements`, { body, idempotent: true });
/** STL-14 */
export const listBankLines = (q: { status?: BankLineStatus; importId?: string; cursor?: string; limit?: number }) =>
  request<BankLinePage>(`${FIN}/bank-lines${query({ ...q })}`);
/** STL-15 */
export const matchBankLine = (id: string, body: BankLineMatchRequestInput) =>
  request<BankLine>(`${FIN}/bank-lines/${enc(id)}/match`, { body });
/** STL-16 */
export const unmatchBankLine = (id: string, body: BankLineUnmatchRequestInput) =>
  request<BankLine>(`${FIN}/bank-lines/${enc(id)}/unmatch`, { body });
/** PAY-02 rows of one order (bank-line matching picks one of them). */
export const listOrderPayments = (orderId: string) =>
  request<AdminPaymentPage>(`${FIN}/payments${query({ orderId, limit: 20 })}`);
