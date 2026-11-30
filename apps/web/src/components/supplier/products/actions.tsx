"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, ConfirmDialog, EmptyState, useToast } from "@tenzen/ui";
import {
  archiveProduct,
  deleteProduct,
  describeFailure,
  duplicateProduct,
  submitProduct,
  unarchiveProduct,
  type ApiFailure,
  type ProductStatus,
} from "../api";

export type RowAction = "submit" | "archive" | "unarchive" | "delete" | "duplicate";
export interface ActionTarget {
  id: string;
  name: string;
  status: ProductStatus;
}

/** Plain-language text for a product action failure (spec 10), with the submit rules spelled out. */
export function productFailure(r: ApiFailure, what: string): string {
  if (r.status === 403 && (r.reason === "supplier_not_verified" || r.reason === "supplier_suspended")) {
    return r.message ?? "Your company can't submit products right now.";
  }
  if (r.status === 422 && r.issues.length) {
    const list = [...new Set(r.issues.map((i) => i.message))].slice(0, 3).join(" ");
    return `Complete the listing first. ${list}`;
  }
  if (r.status === 404) return "This product no longer exists. Reload the list.";
  if (r.status === 409 && r.reason === "revision_pending") {
    return r.message ?? "Changes to this product are waiting for review.";
  }
  if (r.status === 409 && r.reason === "invalid_state_transition") {
    return r.message ?? "This product changed meanwhile. Reload and try again.";
  }
  return describeFailure(r, what);
}

/**
 * Row and page actions shared by WF-038 and WF-039: submit (PRD-05), archive (PRD-06, confirmed), unarchive (PRD-07),
 * delete a draft (PRD-08, confirmed) and duplicate (PRD-09, opens the copy). The server decides; this only asks.
 */
export function useProductActions(onDone: (action: RowAction, target: ActionTarget) => void) {
  const toast = useToast();
  const router = useRouter();
  const [confirm, setConfirm] = useState<{ action: "archive" | "delete"; target: ActionTarget } | null>(
    null,
  );
  const [busy, setBusy] = useState<string | null>(null);

  const call = async (action: RowAction, t: ActionTarget): Promise<string | null> => {
    switch (action) {
      case "submit": {
        const r = await submitProduct(t.id);
        if (!r.ok) return productFailure(r, "submit this product");
        toast.toast({
          tone: "success",
          title: `${t.name} was sent for review`,
          description: "Moderation usually decides within 24 hours.",
        });
        return null;
      }
      case "archive": {
        const r = await archiveProduct(t.id);
        if (!r.ok) return productFailure(r, "archive this product");
        toast.toast({ tone: "success", title: `${t.name} was archived` });
        return null;
      }
      case "unarchive": {
        const r = await unarchiveProduct(t.id);
        if (!r.ok) return productFailure(r, "restore this product");
        toast.toast({
          tone: "success",
          title: `${t.name} was restored`,
          description:
            r.data.status === "approved"
              ? "It's live in the marketplace again."
              : "It's a draft again. Submit it for review to go live.",
        });
        return null;
      }
      case "delete": {
        const r = await deleteProduct(t.id);
        if (!r.ok) return productFailure(r, "delete this draft");
        toast.toast({ tone: "success", title: `${t.name} was deleted` });
        return null;
      }
      case "duplicate": {
        const r = await duplicateProduct(t.id);
        if (!r.ok) return productFailure(r, "duplicate this product");
        toast.toast({ tone: "success", title: `Copy created as ${r.data.id}` });
        router.push(`/supplier/products/${encodeURIComponent(r.data.id)}/edit`);
        return null;
      }
    }
  };

  const run = async (action: RowAction, t: ActionTarget) => {
    if (action === "archive" || action === "delete") {
      setConfirm({ action, target: t });
      return;
    }
    setBusy(`${action}:${t.id}`);
    const err = await call(action, t);
    setBusy(null);
    if (err) toast.toast({ tone: "error", title: err });
    else onDone(action, t);
  };

  const dialog = (
    <ConfirmDialog
      open={confirm !== null}
      onOpenChange={(o) => !o && setConfirm(null)}
      title={
        confirm?.action === "delete"
          ? `Delete the draft ${confirm.target.name}?`
          : `Archive ${confirm?.target.name ?? "this product"}?`
      }
      description={
        confirm?.action === "delete"
          ? "The draft and its unsent changes are removed. This can't be undone."
          : confirm?.target.status === "approved"
            ? "Buyers will no longer find it in the marketplace. Unsent changes are discarded. You can restore it later."
            : "It moves to the Archived tab. You can restore it later."
      }
      confirmLabel={confirm?.action === "delete" ? "Delete Draft" : "Archive Product"}
      tone="danger"
      onConfirm={async () => {
        if (!confirm) return;
        const err = await call(confirm.action, confirm.target);
        if (err) throw new Error(err);
        onDone(confirm.action, confirm.target);
      }}
    />
  );
  return { run, busy, dialog };
}

/** The actions a role may offer for a status (mirrors the server's allowedActions; the API still decides). */
export function rowActionsFor(
  status: ProductStatus,
  can: { write: boolean; manage: boolean },
): { edit: boolean; actions: RowAction[] } {
  const actions: RowAction[] = [];
  const editable = ["draft", "rejected", "changes_requested", "approved"].includes(status);
  if (can.write) {
    if (["draft", "rejected", "changes_requested"].includes(status)) actions.push("submit");
    actions.push("duplicate");
  }
  if (can.manage) {
    if (["draft", "approved", "rejected", "changes_requested"].includes(status)) actions.push("archive");
    if (status === "archived") actions.push("unarchive");
    if (status === "draft") actions.push("delete");
  }
  return { edit: can.write && editable, actions };
}

export const ACTION_LABELS: Record<RowAction, string> = {
  submit: "Submit for Review",
  archive: "Archive",
  unarchive: "Restore from Archive",
  delete: "Delete Draft",
  duplicate: "Duplicate",
};

/** A product that doesn't exist or belongs to another company (the API answers 404 for both; no enumeration). */
export function ProductNotFound() {
  return (
    <div data-testid="product-not-found">
      <EmptyState
        headingLevel={1}
        title="We couldn't find this product"
        description="It may have been deleted, or the link is wrong."
        action={
          <Button asChild variant="primary">
            <Link href="/supplier/products">Go to Products</Link>
          </Button>
        }
      />
    </div>
  );
}
