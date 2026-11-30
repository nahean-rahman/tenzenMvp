/** Pure summary for DocumentChecklist. Statuses are the `document` machine in status.ts (spec 08/09). */
export interface ChecklistCountable {
  required?: boolean | undefined;
  status: string;
}

export interface ChecklistSummary {
  required: number;
  requiredApproved: number;
  /** Rows that need the user to act (missing, rejected, info requested, expired or expiring). */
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
    if (ACTION_STATUSES.has(it.status)) needsAction += 1;
  }
  return { required, requiredApproved, needsAction };
}

/** Whether the row's action reads "Upload" (nothing on file yet) or "Replace". */
export const checklistActionLabel = (status: string): "Upload" | "Replace" =>
  status === "not_uploaded" ? "Upload" : "Replace";
