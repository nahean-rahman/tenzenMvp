// Shared "Send inquiry" (INQ-01) for every discovery screen (WF-001, WF-005…009). Usage:
//
//   // server component
//   const viewer = inquiryViewerOf(await getCurrentUser());
//   <InquiryProvider viewer={viewer} quoteRequestEnabled={flags.FF_PDP_REQUEST_QUOTE}>
//     <SendInquiryButton target={{ supplier: { id, name, href }, product: { id, name, unit, moq } }} />
//     // or, for ProductCard / SupplierCard / StickyActionBar actions inside a client component:
//     //   const action = useInquiryAction(target);  → { label, onClick, disabledReason }
//   </InquiryProvider>
//
// Guests get the auth prompt; after sign-in the page reopens with `?resume=inquiry.SUP-….PRD-…` and the matching
// trigger opens the modal (BR-AUTH-16). Viewer / supplier-only / staff / "view as" users see the action disabled with
// the reason; the server enforces the same rule.
export { AuthPrompt, type AuthPromptProps } from "./auth-prompt";
// The modal itself is loaded on demand by InquiryProvider (PERF S1): import it from "./inquiry-modal" directly if a
// screen ever needs it statically; only its types are re-exported here so the barrel does not pull it in.
export type { InquiryModalProps, InquiryTarget } from "./inquiry-modal";
export {
  InquiryProvider,
  PRODUCT_CARD_INQUIRY_LABEL,
  SendInquiryButton,
  useInquiry,
  useInquiryAction,
  type InquiryProviderProps,
  type SendInquiryButtonProps,
} from "./inquiry-provider";
export {
  encodeResume,
  markResumeIntent,
  parseResume,
  resumeNext,
  signInForResume,
  takeResumeIntent,
  withoutResume,
  type ResumeAction,
} from "./resume";
export {
  INQUIRY_REASONS,
  ORDER_REASONS,
  SAVE_REASONS,
  inquiryViewerOf,
  orderViewerOf,
  saveViewerOf,
  type ActionViewer,
} from "./viewer";
