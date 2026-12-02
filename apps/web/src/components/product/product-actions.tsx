"use client";
import { FileQuestion, Heart, PackagePlus, Send, Share2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, SaveToggle, StickyActionBar, useToast, type BarAction } from "@tenzen/ui";
import {
  AuthPrompt,
  encodeResume,
  markResumeIntent,
  parseResume,
  signInForResume,
  takeResumeIntent,
  useInquiryAction,
  withoutResume,
  type ActionViewer,
  type InquiryTarget,
} from "@/components/inquiry";
import {
  describeFailure,
  recordView,
  saveItem,
  unsaveItem,
} from "@/components/inquiry/inquiry-api";
import { useRequestOrder } from "@/components/buyer/orders/request-order";

const here = () => ({
  pathname: window.location.pathname,
  search: window.location.search,
  hash: window.location.hash,
});

/**
 * SAVE-02/03 heart for one product with the caller's state from SAVE-01. Guests get the auth prompt and the save
 * resumes after sign-in (`?resume=save.PRD-…`, BR-AUTH-16). 404 on unsave means it is no longer saved.
 * Security review M2 L-5: the save runs on return only when this tab started that sign-in (one-time sessionStorage
 * marker); a `resume=save…` link opened any other way highlights the Save button and waits for a click.
 */
function useProductSave(productId: string, viewer: ActionViewer, initialSavedId: string | null) {
  const toast = useToast();
  const [savedId, setSavedId] = useState<string | null>(initialSavedId);
  const [pending, setPending] = useState(false);
  const [highlight, setHighlight] = useState(false);
  const [auth, setAuth] = useState<{ open: boolean; href: string }>({
    open: false,
    href: "/auth/sign-in",
  });

  const fail = useCallback(
    (status: number, text: string) => {
      toast.toast({
        tone: "error",
        title: status === 401 ? "Your session has ended" : "We couldn't update your saved products",
        description: status === 401 ? "Sign in again to save products." : text,
      });
    },
    [toast],
  );

  const save = useCallback(async () => {
    setPending(true);
    const r = await saveItem("product", productId);
    setPending(false);
    if (r.ok) {
      setSavedId(r.data.id);
      toast.toast({
        tone: "success",
        title: "Saved",
        description: "Find it under Saved products.",
      });
      return;
    }
    if (r.status === 422) {
      fail(
        r.status,
        "This product can't be saved right now. Reload the page to see if it is still available.",
      );
      return;
    }
    fail(r.status, describeFailure(r, "save"));
  }, [productId, toast, fail]);

  const unsave = useCallback(
    async (id: string) => {
      setPending(true);
      const r = await unsaveItem(id);
      setPending(false);
      if (r.ok || r.status === 404) {
        setSavedId(null);
        toast.toast({ tone: "success", title: "Removed from saved products" });
        return;
      }
      fail(r.status, describeFailure(r, "remove"));
    },
    [toast, fail],
  );

  const toggle = useCallback(() => {
    if (pending) return;
    if (viewer.kind === "guest") {
      const loc = here();
      const action = { action: "save" as const, itemId: productId };
      markResumeIntent(encodeResume(action));
      setAuth({
        open: true,
        href: signInForResume(loc.pathname, loc.search, action),
      });
      return;
    }
    if (viewer.kind !== "allowed") return;
    setHighlight(false);
    if (savedId) void unsave(savedId);
    else void save();
  }, [pending, viewer, productId, savedId, save, unsave]);

  // Resume a guest's save after sign-in (once).
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    const loc = here();
    const r = parseResume(new URLSearchParams(loc.search).get("resume"));
    if (!r || r.action !== "save" || r.itemId !== productId) return;
    window.history.replaceState(
      window.history.state,
      "",
      withoutResume(loc.pathname, loc.search, loc.hash),
    );
    const intended = takeResumeIntent(encodeResume(r));
    if (viewer.kind !== "allowed" || initialSavedId) return;
    // After the commit, not inside it (save() and the highlight update state).
    if (intended) void Promise.resolve().then(save);
    else
      void Promise.resolve().then(() => {
        setHighlight(true);
        toast.toast({
          tone: "info",
          title: "Save this product?",
          description: "Select the heart to add it to your saved products.",
        });
      });
  }, [productId, viewer, initialSavedId, save, toast]);

  return {
    saved: savedId !== null,
    pending,
    /** A `resume=save…` link arrived without this tab's sign-in marker: point at Save, do not save. */
    highlight,
    toggle,
    disabledReason: viewer.kind === "denied" ? viewer.reason : null,
    auth,
    closeAuth: () => setAuth((a) => ({ ...a, open: false })),
  };
}

export interface ProductActionsProps {
  target: InquiryTarget & { product: NonNullable<InquiryTarget["product"]> };
  saveViewer: ActionViewer;
  initialSavedId: string | null;
  /** D3: "Request quote" only while FF_RELEASE_M3_QUOTING is on (server-computed `actions.requestQuote`). */
  requestQuote: boolean;
  /**
   * D-01 / D6 "Request order" (ORD-01): who may request it, or null while FF_RELEASE_M4_ORDERS is off (server-computed
   * `actions.requestOrder`, ADR-007 §8).
   */
  orderViewer: ActionViewer | null;
  /** Price and MOQ line above the mobile bar. */
  summary?: string;
  /** RECV-02 for signed-in buyers (BR-DISC-03). */
  recordRecentView: boolean;
}

/**
 * WF-006 buy-box actions (≥ 768 px) and the WF-007 mobile sticky bar (< 768 px): [Save] [Send Inquiry]
 * [Request Quote → M3 switch] (CTO D3, at most one orange button) [Request order → M4 switch, outline, D-01].
 * Share copies the canonical link.
 */
export function ProductActions({
  target,
  saveViewer,
  initialSavedId,
  requestQuote,
  orderViewer,
  summary,
  recordRecentView,
}: ProductActionsProps) {
  const toast = useToast();
  const product = target.product;
  const inquiry = useInquiryAction(target);
  const quote = useInquiryAction(target, {
    label: "Request Quote",
    quote: true,
    resume: requestQuote,
  });
  const save = useProductSave(product.id, saveViewer, initialSavedId);
  const order = useRequestOrder(
    { supplierId: target.supplier.id, productId: product.id, quantity: product.moq ?? null },
    orderViewer ?? { kind: "denied", reason: "" },
  );

  const viewed = useRef(false);
  useEffect(() => {
    if (!recordRecentView || viewed.current) return;
    viewed.current = true;
    // BR-DISC-03 upsert; a 422 (no longer public) or any failure is ignored: it never blocks the page.
    void recordView(product.id);
  }, [recordRecentView, product.id]);

  const share = async () => {
    const url = window.location.origin + window.location.pathname;
    try {
      if (
        typeof navigator.share === "function" &&
        window.matchMedia("(max-width: 767px)").matches
      ) {
        await navigator.share({ title: product.name, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      toast.toast({
        tone: "success",
        title: "Link copied",
        description: "Paste it anywhere to share this product.",
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      toast.toast({ tone: "error", title: "We couldn't copy the link", description: url });
    }
  };

  // One orange button: Request Quote when the M3 switch is on (spec 04 §3), otherwise Send Inquiry.
  const inquiryVariant = requestQuote ? "outline" : "primary";
  const barActions: BarAction[] = [
    save.disabledReason
      ? {
          id: "save",
          label: "Save",
          icon: <Heart aria-hidden="true" size={18} />,
          disabledReason: save.disabledReason,
        }
      : {
          id: "save",
          label: `Save ${product.name}`,
          iconOnly: true,
          icon: <Heart aria-hidden="true" size={20} fill={save.saved ? "currentColor" : "none"} />,
          pressed: save.saved,
          loading: save.pending,
          onClick: save.toggle,
        },
    {
      id: "inquiry",
      label: inquiry.label,
      variant: inquiryVariant,
      ...(inquiry.onClick ? { onClick: inquiry.onClick } : {}),
      ...(inquiry.disabledReason ? { disabledReason: inquiry.disabledReason } : {}),
    },
    ...(requestQuote
      ? [
          {
            id: "quote",
            label: quote.label,
            variant: "primary" as const,
            ...(quote.onClick ? { onClick: quote.onClick } : {}),
            ...(quote.disabledReason ? { disabledReason: quote.disabledReason } : {}),
          },
        ]
      : []),
    ...(orderViewer
      ? [
          {
            id: "order",
            label: order.label,
            variant: "outline" as const,
            loading: order.loading ?? false,
            ...(order.onClick ? { onClick: order.onClick } : {}),
            ...(order.disabledReason ? { disabledReason: order.disabledReason } : {}),
          },
        ]
      : []),
  ];

  return (
    <>
      <div className="hidden flex-wrap items-center gap-3 md:flex" data-testid="pdp-actions">
        {requestQuote ? (
          <Button
            variant="primary"
            size="lg"
            onClick={quote.onClick}
            {...(quote.disabledReason ? { disabledReason: quote.disabledReason } : {})}
            iconLeft={<FileQuestion aria-hidden="true" size={18} />}
            data-testid="pdp-request-quote"
          >
            {quote.label}
          </Button>
        ) : null}
        <Button
          variant={inquiryVariant}
          size="lg"
          onClick={inquiry.onClick}
          {...(inquiry.disabledReason ? { disabledReason: inquiry.disabledReason } : {})}
          iconLeft={<Send aria-hidden="true" size={18} />}
          data-testid="pdp-send-inquiry"
        >
          {inquiry.label}
        </Button>
        {orderViewer ? (
          <Button
            variant="outline"
            size="lg"
            onClick={order.onClick}
            loading={order.loading ?? false}
            {...(order.disabledReason ? { disabledReason: order.disabledReason } : {})}
            iconLeft={<PackagePlus aria-hidden="true" size={18} />}
            data-testid="pdp-request-order"
          >
            {order.label}
          </Button>
        ) : null}
        {save.disabledReason ? (
          <Button
            variant="outline"
            size="lg"
            disabledReason={save.disabledReason}
            iconLeft={<Heart aria-hidden="true" size={18} />}
            data-testid="pdp-save"
          >
            Save
          </Button>
        ) : (
          <SaveToggle
            itemName={product.name}
            saved={save.saved}
            pending={save.pending}
            onToggle={save.toggle}
            size="md"
            className={save.highlight ? "size-12 outline-2 outline-offset-2 outline-ink" : "size-12"}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="ghost"
          size="sm"
          onClick={share}
          iconLeft={<Share2 aria-hidden="true" size={16} />}
          data-testid="pdp-share"
        >
          Share
        </Button>
      </div>
      <StickyActionBar
        actions={barActions}
        label="Product actions"
        {...(summary ? { summary } : {})}
        className="bottom-[calc(3.5rem+env(safe-area-inset-bottom))] pb-3"
      />
      <AuthPrompt
        open={save.auth.open}
        onOpenChange={(o) => (o ? undefined : save.closeAuth())}
        title="Sign in to save products"
        description="Sign in with your buyer account. We'll bring you back here and save this product."
        signInHref={save.auth.href}
      />
    </>
  );
}
