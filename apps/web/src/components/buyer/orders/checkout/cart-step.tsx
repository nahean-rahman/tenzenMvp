"use client";
// WF-020 cart step (`/buyer/orders/new?from=cart`, CTO D6): the company's Draft orders, one per supplier, each a
// SupplierDraftCard with quantity edits (ORD-02, versioned: 409 → ConflictBanner), remove line, delete Draft (ORD-04,
// confirm first), the MOQ warning (B-40 off: warning only) with "Move to RFQ" (RFQ-01 prefill), and "Checkout
// <supplier>" → the review step for that Draft. No platform fee line (B-17). Viewers see the cart read-only.
import { ShoppingCart } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  ConflictBanner,
  EmptyState,
  InlineAlert,
  Input,
  SupplierDraftCard,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
  type OrderLineView,
} from "@tenzen/ui";
import Link from "@/components/link";
import { PageSkeleton, LoadFailure, useResource } from "@/components/supplier/states";
import {
  deleteDraft,
  describeFailure,
  getOrder,
  listDraftOrders,
  updateDraft,
  type ApiResult,
  type BuyerOrder,
} from "./api";
import { lineView, moveToRfqHref, parseQuantity, stepHref, supplierLink } from "./model";

type CardState = {
  busy?: boolean;
  error?: string | null;
  conflict?: boolean;
};

/** ORD-05 Drafts, then ORD-06 for each (the edit needs `version` and `actions`; one Draft per supplier, D6). */
async function loadDrafts(): Promise<ApiResult<BuyerOrder[]>> {
  const list = await listDraftOrders();
  if (!list.ok) return list;
  const details = await Promise.all(list.data.items.map((o) => getOrder(o.id)));
  const out: BuyerOrder[] = [];
  for (const d of details) {
    if (d.ok) out.push(d.data);
    // A Draft placed or deleted meanwhile (404 / not draft) simply drops out of the cart.
    else if (d.status !== 404) return d;
  }
  return { ok: true, data: out.filter((o) => o.status === "draft") };
}

export function CartStep({
  canPlace,
  readOnlyReason,
  moqBlocking,
}: {
  /** buyer.orders.place and not "view as" (the server's `actions` decide per Draft too). */
  canPlace: boolean;
  /** Why the cart is read-only (Viewer role or "view as"), shown above the cards. */
  readOnlyReason: string | null;
  /** FF_DIRECT_ORDER_MOQ_CHECK (BR-ORD-27 proposed): below-MOQ blocks checkout. Off by default (B-40). */
  moqBlocking: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { res, reload, set } = useResource(loadDrafts);
  const [edits, setEdits] = useState<Record<string, Record<string, string>>>({});
  const [cards, setCards] = useState<Record<string, CardState>>({});
  const [toDelete, setToDelete] = useState<BuyerOrder | null>(null);
  const conflictRefs = useRef<Record<string, HTMLDivElement | null>>({});
  // A 409 moves focus to that card's ConflictBanner. Requested as state and done in an effect, i.e. after React has
  // committed the banner: a requestAnimationFrame from the failed save could run before the commit (the update is
  // scheduled, not synchronous), find no banner yet and leave focus behind.
  const [focusConflict, setFocusConflict] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (focusConflict) conflictRefs.current[focusConflict.id]?.focus();
  }, [focusConflict]);

  const drafts = useMemo(() => (res.state === "ready" ? res.data : []), [res]);

  const changedLines = useCallback(
    (o: BuyerOrder) =>
      o.lines.filter((l) => {
        const v = edits[o.id]?.[l.id];
        return v !== undefined && parseQuantity(v) !== l.quantity;
      }),
    [edits],
  );
  const dirtyCount = drafts.reduce((n, o) => n + changedLines(o).length, 0);
  const guard = useUnsavedChangesGuard(dirtyCount > 0);

  const patchCard = (id: string, s: CardState) =>
    setCards((c) => ({ ...c, [id]: { ...c[id], ...s } }));
  const replaceDraft = (o: BuyerOrder) =>
    set(drafts.map((d) => (d.id === o.id ? o : d)).filter((d) => d.status === "draft"));
  const clearEdits = (id: string) =>
    setEdits((e) => {
      const next = { ...e };
      delete next[id];
      return next;
    });

  const failCard = (o: BuyerOrder, r: Exclude<ApiResult<unknown>, { ok: true }>) => {
    if (r.status === 409 && r.reason === "stale_version") {
      patchCard(o.id, { busy: false, conflict: true, error: null });
      // A new object each time, so a second 409 on the same card focuses its banner again.
      setFocusConflict({ id: o.id });
      return;
    }
    patchCard(o.id, { busy: false, error: describeFailure(r, "update the cart") });
  };

  /** ORD-02 with the full line list; `drop` removes one line. Returns the new Draft or null on failure. */
  const saveLines = async (o: BuyerOrder, drop?: string): Promise<BuyerOrder | null> => {
    const lines = o.lines
      .filter((l) => l.id !== drop)
      .map((l) => {
        const v = edits[o.id]?.[l.id];
        const n = v === undefined ? l.quantity : parseQuantity(v);
        return { lineId: l.id, quantity: n ?? l.quantity };
      });
    const invalid = o.lines.some((l) => {
      const v = edits[o.id]?.[l.id];
      return l.id !== drop && v !== undefined && parseQuantity(v) === null;
    });
    if (invalid) {
      patchCard(o.id, { error: "Enter a whole number of 1 or more for each quantity." });
      return null;
    }
    patchCard(o.id, { busy: true, error: null });
    const r = await updateDraft(o.id, { version: o.version, lines });
    if (!r.ok) {
      failCard(o, r);
      return null;
    }
    patchCard(o.id, { busy: false, error: null, conflict: false });
    clearEdits(o.id);
    replaceDraft(r.data);
    return r.data;
  };

  const reloadCard = async (o: BuyerOrder) => {
    patchCard(o.id, { busy: true });
    const r = await getOrder(o.id);
    clearEdits(o.id);
    if (r.ok) {
      replaceDraft(r.data);
      patchCard(o.id, { busy: false, conflict: false, error: null });
    } else if (r.status === 404) {
      set(drafts.filter((d) => d.id !== o.id));
    } else {
      patchCard(o.id, { busy: false, error: describeFailure(r, "load") });
    }
  };

  const checkout = async (o: BuyerOrder) => {
    let target: BuyerOrder | null = o;
    if (changedLines(o).length > 0) target = await saveLines(o);
    if (!target) return;
    router.push(stepHref("review", target.id));
  };

  if (res.state === "loading") return <PageSkeleton label="Loading your cart" cards={2} />;
  if (res.state === "error")
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void reload()}
        resource="your cart"
        next="/buyer/orders/new?from=cart"
        exit={{ href: "/buyer", label: "Go to Buyer Dashboard" }}
      />
    );

  if (drafts.length === 0)
    return (
      <div data-testid="cart-empty">
        <EmptyState
          icon={<ShoppingCart size={24} />}
          title="Your cart is empty"
          description="Use “Request order” on a product page to add it here. Each supplier becomes a separate order."
          action={
            <Button asChild variant="primary">
              <Link href="/search">Browse Products</Link>
            </Button>
          }
        />
      </div>
    );

  const single = drafts.length === 1;
  return (
    <div className="flex flex-col gap-4" data-testid="cart-step">
      {readOnlyReason ? (
        <div data-testid="cart-read-only">
          <InlineAlert tone="info" title="View only">
            {readOnlyReason}
          </InlineAlert>
        </div>
      ) : null}
      <p className="t-body text-ink-muted">
        Each supplier becomes a separate order. Orders are sent to each supplier for acceptance;
        unaccepted orders auto-cancel after 5 days.
      </p>
      {drafts.map((o) => {
        const st = cards[o.id] ?? {};
        const editable = canPlace && o.actions.edit;
        const lines = o.lines.map(lineView);
        const changed = changedLines(o).length;
        const below = o.lines.some((l) => l.belowMoq);
        return (
          <div key={o.id} className="flex flex-col gap-2" data-testid={`draft-${o.id}`}>
            {st.conflict ? (
              <ConflictBanner
                ref={(el) => {
                  conflictRefs.current[o.id] = el;
                }}
                resource={`the Draft for ${o.supplier.name}`}
                changedAt={o.updatedAt}
                reloading={!!st.busy}
                onReload={() => void reloadCard(o)}
              />
            ) : null}
            <SupplierDraftCard
              orderId={o.id}
              supplier={{
                name: o.supplier.name,
                href: supplierLink(o.supplier),
                verificationLevel: o.supplier.verificationLevel,
              }}
              lines={lines}
              currency={o.currency}
              subtotalMinor={o.subtotal.amountMinor}
              moqMode={moqBlocking ? "blocking" : "warning"}
              moveToRfqHref={editable ? moveToRfqHref(o.supplier.id, o.lines) : null}
              linkComponent={Link}
              busy={!!st.busy}
              error={st.error ?? null}
              {...(editable
                ? {
                    renderQuantity: (l: OrderLineView) => (
                      <Input
                        type="text"
                        inputMode="numeric"
                        aria-label={`Quantity of ${l.name} (${l.unit})`}
                        value={edits[o.id]?.[l.id] ?? String(l.quantity)}
                        disabled={!!st.busy}
                        onChange={(e) =>
                          setEdits((x) => ({
                            ...x,
                            [o.id]: { ...x[o.id], [l.id]: e.target.value },
                          }))
                        }
                        className="w-28"
                        data-testid="line-quantity"
                      />
                    ),
                    onRemoveLine: (l: OrderLineView) => {
                      if (o.lines.length === 1) setToDelete(o);
                      else void saveLines(o, l.id);
                    },
                  }
                : {})}
              {...(canPlace && o.actions.delete ? { onDelete: () => setToDelete(o) } : {})}
              actions={
                editable ? (
                  <>
                    {changed > 0 ? (
                      <Button
                        variant="outline"
                        loading={!!st.busy}
                        onClick={() => void saveLines(o)}
                        data-testid="save-quantities"
                      >
                        Update Quantities
                      </Button>
                    ) : null}
                    {o.actions.submit ? (
                      <Button
                        variant={single ? "primary" : "outline-brand"}
                        onClick={() => void checkout(o)}
                        {...(st.busy ? { loading: true } : {})}
                        {...(moqBlocking && below
                          ? {
                              disabledReason:
                                "Increase the quantity to the minimum order quantity first.",
                            }
                          : {})}
                        data-testid="checkout-supplier"
                        // T6-16: long supplier names wrap inside the button (no horizontal scroll at 375, spec 10);
                        // the full name stays visible and is the button's accessible name. `wrap` (UX-M6-1) keeps
                        // vertical padding so the wrapped lines never touch the border.
                        wrap
                        className="max-w-full [overflow-wrap:anywhere]"
                      >
                        Checkout {o.supplier.name}
                      </Button>
                    ) : null}
                  </>
                ) : null
              }
            />
          </div>
        );
      })}
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        title={`Delete Draft ${toDelete?.id ?? ""}?`}
        description={`The items from ${toDelete?.supplier.name ?? "this supplier"} are removed from your cart. This can't be undone.`}
        confirmLabel="Delete Draft"
        tone="danger"
        onConfirm={async () => {
          const o = toDelete;
          if (!o) return;
          const r = await deleteDraft(o.id);
          if (!r.ok && r.status !== 404) throw new Error(describeFailure(r, "delete the Draft"));
          clearEdits(o.id);
          set(drafts.filter((d) => d.id !== o.id));
          toast({ tone: "success", title: `Draft ${o.id} deleted` });
        }}
      />
      <UnsavedChangesDialog {...guard.dialogProps} formName="Cart" changedCount={dirtyCount} />
    </div>
  );
}
