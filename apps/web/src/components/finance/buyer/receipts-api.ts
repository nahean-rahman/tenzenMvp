// WF-028 / WF-023 buyer payment receipts (BR-FIN-09 approved D-31, B-19; FF_PAYMENT_RECEIPTS): INV-10 create and the
// `payment_receipt` upload (UPL-01 intent → PUT → UPL-02 complete through the shared upload helper). INV-09 lives in
// ../api.ts (`listBuyerReceipts`). Never throws for API failures: returns `ApiResult`.
import type { PaymentReceipt, PaymentReceiptCreateInput, UploadPurpose } from "@tenzen/shared";
import type { UploadContext } from "@tenzen/ui";
import type { ApiFailure, ApiResult, FieldIssue } from "@/components/shell/api-failure";
import { uploadFile } from "@/components/supplier/api";

/** Uploads a receipt (PDF or image) as `payment_receipt` and returns the upload id once UPL-02 confirmed it. */
export const uploadReceiptFile = (file: File, ctx: UploadContext, workspaceKey: string | null) =>
  uploadFile(file, "payment_receipt" satisfies UploadPurpose, ctx, workspaceKey);

/** INV-10 POST /api/v1/buyer/payment-receipts (Idempotency-Key required). */
export async function createBuyerReceipt(body: PaymentReceiptCreateInput): Promise<ApiResult<PaymentReceipt>> {
  let res: Response;
  try {
    res = await fetch("/api/v1/buyer/payment-receipts", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { accept: "application/json", "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0, code: null, reason: null, message: null, issues: [], requestId: null, details: {} };
  }
  let json: Record<string, unknown> | null = null;
  try {
    const text = await res.text();
    json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    json = null;
  }
  if (res.ok) return { ok: true, data: json as unknown as PaymentReceipt };
  const err = (json?.error ?? null) as { code?: string; message?: string; requestId?: string; details?: Record<string, unknown> } | null;
  const details = err?.details ?? {};
  const failure: ApiFailure = {
    ok: false,
    status: res.status,
    code: err?.code ?? null,
    reason: typeof details.reason === "string" ? details.reason : null,
    message: err?.message ?? null,
    issues: Array.isArray(details.issues) ? (details.issues as FieldIssue[]) : [],
    requestId: err?.requestId ?? res.headers.get("x-request-id"),
    details,
  };
  return failure;
}
