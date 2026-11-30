import { describe, expect, it } from "vitest";
import { checklistActionLabel, checklistSummary } from "./document-checklist";

describe("checklistSummary", () => {
  it("counts required approvals and rows needing action (an optional document nobody uploaded is not one)", () => {
    expect(
      checklistSummary([
        { required: true, status: "approved" },
        { required: true, status: "expiring" },
        { required: true, status: "rejected" },
        { required: true, status: "pending_review" },
        { required: false, status: "not_uploaded" },
      ]),
    ).toEqual({ required: 4, requiredApproved: 2, needsAction: 2 });
    expect(
      checklistSummary([
        { required: false, status: "rejected" },
        { required: false, status: "not_uploaded", error: "Upload failed" },
        { required: false, status: "not_uploaded" },
      ]),
    ).toEqual({ required: 0, requiredApproved: 0, needsAction: 2 });
    expect(checklistSummary([])).toEqual({ required: 0, requiredApproved: 0, needsAction: 0 });
  });
  it("labels the action Upload only when nothing is on file", () => {
    expect(checklistActionLabel("not_uploaded")).toBe("Upload");
    expect(checklistActionLabel("expired")).toBe("Replace");
  });
});
