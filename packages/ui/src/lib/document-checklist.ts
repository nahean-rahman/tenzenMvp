/** Pure summary for DocumentChecklist. Statuses are the `document` machine in status.ts (spec 08/09). */
export interface ChecklistCountable {
  required?: boolean | undefined;
  status: string;
  /** A failed upload on the row (it needs the user's action even when the document is optional). */
  error?: unknown;
}

export interface ChecklistSummary {
  required: number;
  requiredApproved: number;
  /**
   * Rows that need the user to act: required documents that are missing, rejected, info requested, expired or
   * expiring, and optional ones only once something is on file with a problem (or an upload failed). An optional
   * document nobody uploaded is not an action (UX review M1, UX-10).
   */
  needsAction: number;
}

const ACTION_STATUSES = new Set([
  "not_uploaded",
  "rejected",
  "info_requested",
  "expired",
  "expiring",
]);

export function checklistSummary(items: readonly ChecklistCountable[]): ChecklistSummary {
  let required = 0;
  let requiredApproved = 0;
  let needsAction = 0;
  for (const it of items) {
    if (it.required) {
      required += 1;
      if (it.status === "approved" || it.status === "expiring") requiredApproved += 1;
    }
    if (it.error || (ACTION_STATUSES.has(it.status) && (it.required || it.status !== "not_uploaded"))) needsAction += 1;
  }
  return { required, requiredApproved, needsAction };
}

/** Whether the row's action reads "Upload" (nothing on file yet) or "Replace". */
export const checklistActionLabel = (status: string): "Upload" | "Replace" =>
  status === "not_uploaded" ? "Upload" : "Replace";
