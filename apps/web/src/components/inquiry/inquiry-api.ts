"use client";
// Browser client for the discovery actions that need a signed-in buyer: INQ-01 send inquiry (with UPL-01/02
// `inquiry_attachment` uploads), SAVE-01..03 save heart and RECV-02 recently viewed. Mirrors docs/api/openapi.yaml
// (x-api-id INQ-01, SAVE-01, SAVE-02, SAVE-03, RECV-02); the request body type is the shared Zod schema's input.
// Same-origin, cookie session; never throws: callers render the error / permission / session-expired states.
import type { InquiryCreateInput } from "@tenzen/shared";
import type { UploadContext } from "@tenzen/ui";
import {
  describeFailure,
  issuesByPath,
  type ApiFailure,
  type ApiResult,
  type FieldIssue,
} from "@/components/shell/api-failure";

export type { ApiFailure, ApiResult, FieldIssue };
export { describeFailure, issuesByPath };

type Json = Record<string, unknown>;

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown; idempotent?: boolean } = {},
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
  let json: Json | null = null;
  try {
    const text = await res.text();
    json = text ? (JSON.parse(text) as Json) : null;
  } catch {
    json = null;
  }
  if (res.ok) return { ok: true, data: (json ?? null) as T };
  const err = (json?.error ?? null) as {
    code?: string;
    message?: string;
    requestId?: string;
    details?: Json;
  } | null;
  const details = err?.details ?? {};
  return {
    ok: false,
    status: res.status,
    code: err?.code ?? null,
    reason: typeof details.reason === "string" ? details.reason : null,
    message: err?.message ?? null,
    issues: Array.isArray(details.issues) ? (details.issues as FieldIssue[]) : [],
    requestId: err?.requestId ?? res.headers.get("x-request-id"),
    details,
  };
}

// ---- INQ-01 ----------------------------------------------------------------------------------------------------

/** components/schemas/InquiryCreate (request; `shareBusinessCard` / `quoteRequested` default to false). */
export type InquiryCreateRequest = Omit<
  InquiryCreateInput,
  "shareBusinessCard" | "quoteRequested"
> & {
  shareBusinessCard?: boolean;
  quoteRequested?: boolean;
};

/** components/schemas/InquiryCreated (INQ-01 201). */
export interface InquiryCreated {
  id: string;
  status: string;
  supplier: { id: string; slug: string; name: string };
  product: { id: string; slug: string; name: string } | null;
  /** The buyer thread (WF-019) ships in M3; null until then (D1). */
  threadPath: string | null;
  createdAt: string;
}

export const sendInquiry = (body: InquiryCreateRequest) =>
  request<InquiryCreated>("/api/v1/buyer/inquiries", { body, idempotent: true });

/** UPL-01 → storage → UPL-02 with purpose `inquiry_attachment` (BR-FILE-03: PDF, JPG, PNG, WEBP, XLSX). */
// The upload helper lives in the supplier client; it is loaded when the first attachment is picked, so the product
// and search pages do not ship that whole client (perf M4 P1).
export async function uploadInquiryAttachment(
  file: File,
  ctx: UploadContext,
  workspaceKey: string | null,
): Promise<string> {
  const { uploadFile } = await import("@/components/supplier/api");
  return uploadFile(file, "inquiry_attachment", ctx, workspaceKey);
}

// ---- SAVE-01..03, RECV-02 ----------------------------------------------------------------------------------------

/** components/schemas/SavedItem (the fields the heart needs). */
export interface SavedItemRef {
  id: string;
  itemType: "product" | "supplier";
  itemId: string;
}

/** SAVE-02: 201 new, 200 already saved; both return the row. */
export const saveItem = (itemType: "product" | "supplier", itemId: string) =>
  request<SavedItemRef>("/api/v1/me/saved-items", { body: { itemType, itemId } });

/** SAVE-03: 204; 404 means it is not saved (any more). */
export const unsaveItem = (savedItemId: string) =>
  request<null>(`/api/v1/me/saved-items/${encodeURIComponent(savedItemId)}`, { method: "DELETE" });

/** RECV-02: 204 (422 `unavailable` and other failures are ignored by the caller). */
export const recordView = (productId: string) =>
  request<null>("/api/v1/me/recently-viewed", { body: { productId } });

/** RECV-02 `{ items }` (BR-DISC-19, FF_GUEST_RECENTLY_VIEWED): merge this browser's guest history after sign-in. */
export const mergeGuestViews = (items: readonly { productId: string; viewedAt: string }[]) =>
  request<null>("/api/v1/me/recently-viewed", { body: { items } });

/** CATL-12 (FF_GUEST_RECENTLY_VIEWED): public cards for the guest strip, in the order given. */
export const guestRecentCards = <T>(ids: readonly string[], currency?: string) => {
  const qs = new URLSearchParams();
  for (const id of ids) qs.append("ids", id);
  if (currency) qs.set("currency", currency);
  return request<{ items: T[] }>(`/api/v1/catalog/product-cards?${qs.toString()}`);
};
