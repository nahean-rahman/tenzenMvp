"use client";
// Confirmed quotation actions (BR-GEN-14: the dialog names the record and the consequence): Withdraw (SQT-06,
// `submitted` / `revised` only, reason required 3–1000 characters, BR-QT-04) and Delete Draft (SQT-08). Each keeps
// its dialog open with the server's message when the action fails.
import { useState } from "react";
import { Button, ConfirmDialog, ReasonDialog } from "@tenzen/ui";
import { deleteQuotation, withdrawQuotation, type SupplierQuotation } from "./api";
import { describeActionFailure } from "./labels";

export function WithdrawAction({
  quotationId,
  onWithdrawn,
  size = "sm",
}: {
  quotationId: string;
  onWithdrawn: (q: SupplierQuotation) => void;
  size?: "sm" | "md";
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        size={size}
        onClick={() => setOpen(true)}
        data-testid="quotation-withdraw"
      >
        Withdraw
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        action="withdraw"
        entity="quotation"
        recordId={quotationId}
        onConfirm={async ({ reason }) => {
          const r = await withdrawQuotation(quotationId, reason ?? "");
          if (!r.ok) throw new Error(describeActionFailure(r, "withdraw the quotation"));
          onWithdrawn(r.data);
        }}
      />
    </>
  );
}

export function DeleteDraftDialog({
  open,
  onOpenChange,
  quotationId,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  quotationId: string;
  onDeleted: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      tone="danger"
      title={`Delete draft ${quotationId}?`}
      description="The draft and its unsent terms are removed. The buyer never saw it. This can't be undone."
      confirmLabel="Delete Draft"
      cancelLabel="Keep Draft"
      onConfirm={async () => {
        const r = await deleteQuotation(quotationId);
        // Already gone (404) is the outcome the person asked for.
        if (!r.ok && r.status !== 404)
          throw new Error(describeActionFailure(r, "delete the draft"));
        onDeleted();
      }}
    />
  );
}

export function DeleteDraftAction({
  quotationId,
  onDeleted,
}: {
  quotationId: string;
  onDeleted: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setOpen(true)}
        data-testid="quotation-delete-draft"
      >
        Delete Draft
      </Button>
      <DeleteDraftDialog
        open={open}
        onOpenChange={setOpen}
        quotationId={quotationId}
        onDeleted={onDeleted}
      />
    </>
  );
}
