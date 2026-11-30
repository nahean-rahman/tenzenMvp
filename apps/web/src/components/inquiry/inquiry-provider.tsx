"use client";
import { Send } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button, type ButtonProps, type CardAction } from "@tenzen/ui";
import { AuthPrompt } from "./auth-prompt";
import dynamic from "next/dynamic";
import type { InquiryTarget } from "./inquiry-modal";
import type { InquiryCreated } from "./inquiry-api";
import { parseResume, signInForResume, withoutResume, type ResumeAction } from "./resume";
import { INQUIRY_REASONS, type ActionViewer } from "./viewer";

const InquiryModal = dynamic(() => import("./inquiry-modal").then((m) => m.InquiryModal), {
  ssr: false,
});

interface InquiryContextValue {
  viewer: ActionViewer;
  /** Opens the inquiry modal (allowed), the auth prompt (guest) or does nothing (denied; the action is disabled). */
  open: (target: InquiryTarget, opts?: { quote?: boolean }) => void;
  /** Why the action is disabled for this target (null = enabled). */
  disabledReason: (target: InquiryTarget) => string | null;
  /** Called by every trigger on mount: opens the modal once when the URL carries this target's `resume` (BR-AUTH-16). */
  offerResume: (target: InquiryTarget) => void;
}

const InquiryContext = createContext<InquiryContextValue | null>(null);

const asResume = (t: InquiryTarget, quote: boolean): ResumeAction => ({
  action: "inquiry",
  supplierId: t.supplier.id,
  productId: t.product?.id ?? null,
  quote,
});

const here = () =>
  typeof window === "undefined"
    ? { pathname: "/", search: "", hash: "" }
    : {
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
      };

export interface InquiryProviderProps {
  /** From `inquiryViewerOf(session)` on the server. */
  viewer: ActionViewer;
  /** FF_PDP_REQUEST_QUOTE (BR-INQ-16, B-04): "Request quote" marks the inquiry as a quotation request. */
  quoteRequestEnabled?: boolean;
  onSent?: (created: InquiryCreated) => void;
  children: ReactNode;
}

/**
 * Mounts ONE inquiry modal and ONE auth prompt for a page and gives every trigger (`SendInquiryButton`,
 * `useInquiryAction`) the same viewer state. Put it around the part of the page that has inquiry actions.
 */
export function InquiryProvider({
  viewer,
  quoteRequestEnabled = false,
  onSent,
  children,
}: InquiryProviderProps) {
  const [target, setTarget] = useState<InquiryTarget | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [quote, setQuote] = useState(false);
  const [openCount, setOpenCount] = useState(0);
  const [auth, setAuth] = useState<{ open: boolean; href: string; quote: boolean }>({
    open: false,
    href: "/auth/sign-in",
    quote: false,
  });
  const [signInHref, setSignInHref] = useState("/auth/sign-in");
  const resumeConsumed = useRef(false);

  const disabledReason = useCallback(
    (t: InquiryTarget): string | null => {
      if (viewer.kind === "denied") return viewer.reason;
      if (viewer.kind === "allowed" && viewer.ownSupplierIds.includes(t.supplier.id))
        return INQUIRY_REASONS.ownCompany;
      return null;
    },
    [viewer],
  );

  const open = useCallback(
    (t: InquiryTarget, opts: { quote?: boolean } = {}) => {
      const loc = here();
      const resumeHref = signInForResume(
        loc.pathname,
        loc.search,
        asResume(t, Boolean(opts.quote)),
      );
      if (viewer.kind === "guest") {
        setAuth({ open: true, href: resumeHref, quote: Boolean(opts.quote) });
        return;
      }
      if (disabledReason(t)) return;
      setSignInHref(resumeHref);
      setTarget(t);
      setQuote(Boolean(opts.quote));
      setOpenCount((n) => n + 1);
      setModalOpen(true);
    },
    [viewer, disabledReason],
  );

  const offerResume = useCallback(
    (t: InquiryTarget) => {
      if (resumeConsumed.current) return;
      const loc = here();
      const r = parseResume(new URLSearchParams(loc.search).get("resume"));
      if (!r || r.action !== "inquiry") return;
      if (r.supplierId !== t.supplier.id || r.productId !== (t.product?.id ?? null)) return;
      resumeConsumed.current = true;
      // Drop `resume` so a reload or a shared link does not reopen the modal.
      window.history.replaceState(
        window.history.state,
        "",
        withoutResume(loc.pathname, loc.search, loc.hash),
      );
      if (viewer.kind === "allowed" && !disabledReason(t)) open(t, { quote: r.quote });
    },
    [viewer, disabledReason, open],
  );

  const value = useMemo(
    () => ({ viewer, open, disabledReason, offerResume }),
    [viewer, open, disabledReason, offerResume],
  );

  return (
    <InquiryContext.Provider value={value}>
      {children}
      {/* PERF S1: the form (uploads, validation) loads on first open, not with every discovery page. */}
      {openCount > 0 ? (
        <InquiryModal
          key={openCount}
          open={modalOpen}
          onOpenChange={setModalOpen}
          target={target}
          workspaceKey={viewer.kind === "allowed" ? viewer.workspaceKey : null}
          quote={quote}
          quoteRequestEnabled={quoteRequestEnabled}
          signInHref={signInHref}
          {...(onSent ? { onSent } : {})}
        />
      ) : null}
      <AuthPrompt
        open={auth.open}
        onOpenChange={(o) => setAuth((a) => ({ ...a, open: o }))}
        title={auth.quote ? "Sign in to request a quote" : "Sign in to send an inquiry"}
        description="Sign in with your buyer account. We'll bring you back here with the inquiry form open."
        signInHref={auth.href}
      />
    </InquiryContext.Provider>
  );
}

export function useInquiry(): InquiryContextValue {
  const ctx = useContext(InquiryContext);
  if (!ctx) throw new Error("useInquiry: wrap the page section in <InquiryProvider viewer={…}>.");
  return ctx;
}

/**
 * UX-10: one label for the inquiry action on every product card (WF-003/004/005/010/012 use "Contact Supplier");
 * supplier cards and the product page keep "Send Inquiry".
 */
export const PRODUCT_CARD_INQUIRY_LABEL = "Contact Supplier";

/**
 * A card / bar action for `ProductCard`, `SupplierCard` or `StickyActionBar`: `{ label, onClick, disabledReason }`.
 * Also resumes the inquiry after sign-in when the URL carries this target (BR-AUTH-16).
 */
export function useInquiryAction(
  target: InquiryTarget,
  opts: { label?: string; quote?: boolean; resume?: boolean } = {},
): CardAction {
  const { open, disabledReason, offerResume } = useInquiry();
  const { resume = true } = opts;
  const reason = disabledReason(target);
  useEffect(() => {
    // Cheap after the first call: offerResume returns at once once a resume was handled or when none is pending.
    if (resume) offerResume(target);
  }, [target, resume, offerResume]);
  return {
    label: opts.label ?? "Send Inquiry",
    onClick: () => open(target, { quote: Boolean(opts.quote) }),
    ...(reason ? { disabledReason: reason } : {}),
  };
}

export interface SendInquiryButtonProps extends Omit<
  ButtonProps,
  "onClick" | "children" | "disabledReason" | "asChild"
> {
  target: InquiryTarget;
  label?: string;
  /** "Request quote" (BR-INQ-16): same modal, quotation marker only while FF_PDP_REQUEST_QUOTE is on. */
  quote?: boolean;
  /** Set false on duplicate triggers for the same target so only one resumes. Default true (first one wins anyway). */
  resume?: boolean;
  icon?: boolean;
}

/** A "Send Inquiry" button wired to the page's `InquiryProvider`. */
export function SendInquiryButton({
  target,
  label,
  quote,
  resume,
  icon = true,
  variant = "primary",
  ...rest
}: SendInquiryButtonProps) {
  const action = useInquiryAction(target, {
    ...(label ? { label } : {}),
    ...(quote ? { quote } : {}),
    ...(resume === false ? { resume } : {}),
  });
  return (
    <Button
      {...rest}
      variant={variant}
      onClick={action.onClick}
      {...(action.disabledReason ? { disabledReason: action.disabledReason } : {})}
      iconLeft={icon && !quote ? <Send aria-hidden="true" size={16} /> : undefined}
    >
      {action.label}
    </Button>
  );
}
