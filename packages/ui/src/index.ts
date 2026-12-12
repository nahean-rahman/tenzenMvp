export { cn } from "./cn";
export { tapTarget } from "./components/ui-classes";

// Design-system components (see docs/DESIGN_SYSTEM.md).
export {
  Button,
  IconButton,
  type ButtonProps,
  type ButtonSize,
  type ButtonVariant,
  type IconButtonProps,
} from "./components/button";
export { Spinner } from "./components/spinner";
export { Tooltip, type TooltipProps } from "./components/tooltip";
export {
  FormField,
  QuietFieldErrors,
  useFieldErrorRole,
  useFieldProps,
  type FormFieldProps,
} from "./components/field";
export { Input, Textarea, type InputProps, type TextareaProps } from "./components/inputs";
export { Select, type SelectOption, type SelectProps } from "./components/select";
export { Combobox, type ComboboxOption, type ComboboxProps } from "./components/combobox";
export {
  Checkbox,
  RadioGroup,
  Switch,
  type CheckboxProps,
  type RadioGroupProps,
  type RadioOption,
  type SwitchProps,
} from "./components/choice";
export { DatePicker, type DatePickerProps } from "./components/date-picker";
export {
  Badge,
  Chip,
  InquiryStatusBadge,
  QuotationStatusBadge,
  RfqStatusBadge,
  StatusBadge,
  VerificationBadge,
  type BadgeProps,
  type BadgeTone,
  type ChipProps,
  type StatusBadgeProps,
} from "./components/badge";
export { Card, CardHeader, type CardProps } from "./components/card";
export { Tabs, type TabItem, type TabsProps } from "./components/tabs";
export {
  Breadcrumbs,
  CursorPagination,
  Pagination,
  type BreadcrumbItem,
  type CursorPaginationProps,
  type PaginationProps,
} from "./components/navigation";
export {
  Avatar,
  DateText,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Money,
  RecordId,
  VisuallyHidden,
} from "./components/misc";
export { Logo } from "./components/logo";
export {
  ConfirmDialog,
  Dialog,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
  type ConfirmDialogProps,
  type DialogProps,
  type UnsavedChangesDialogProps,
} from "./components/dialog";
export { Drawer, type DrawerProps } from "./components/drawer";
export {
  InlineAlert,
  ToastProvider,
  useToast,
  type AlertTone,
  type InlineAlertProps,
} from "./components/feedback";
export {
  AssetList,
  AssetManager,
  FileUpload,
  type Asset,
  type FileUploadProps,
  type UploadContext,
  type UploadItem,
  type UploadResult,
} from "./components/file-upload";
export {
  DataTable,
  type Column,
  type DataTableBreakpoint,
  type DataTableProps,
} from "./components/data-table";
export {
  LoadingRegion,
  Skeleton,
  SkeletonAvatar,
  SkeletonCard,
  SkeletonDetailPage,
  SkeletonProductCard,
  SkeletonTable,
  SkeletonTableRows,
  SkeletonText,
  SkeletonThread,
} from "./components/skeleton";
export {
  EmptyState,
  ErrorState,
  PermissionDenied,
  type StateHeadingLevel,
} from "./components/states";
export {
  StepPreview,
  Stepper,
  type StepPreviewProps,
  type StepPreviewSection,
  type StepperProps,
  type StepperStep,
} from "./components/stepper";
export {
  StatusTimeline,
  type StatusTimelineProps,
  type TimelineEntry,
} from "./components/timeline";
export { ConflictBanner, type ConflictBannerProps } from "./components/conflict-banner";
export {
  DocumentChecklist,
  type DocumentChecklistItem,
  type DocumentChecklistProps,
} from "./components/document-checklist";
export {
  FieldDiff,
  FieldDiffList,
  valuesDiffer,
  type FieldDiffProps,
} from "./components/field-diff";
export {
  RichTextEditor,
  sanitiseRichTextHtml,
  type RichTextEditorHandle,
  type RichTextEditorProps,
} from "./components/rich-text-editor";
export {
  MediaGalleryEditor,
  type MediaGalleryEditorProps,
  type MediaItem,
} from "./components/media-gallery-editor";
export { TreeEditor, expandedPathTo, type TreeEditorProps } from "./components/tree-editor";

// M2 public discovery components (T2-07, T2-08). Presentational only: props in, callbacks out.
export { type LinkComponent } from "./components/link";
export {
  CardGrid,
  CategoryTile,
  ProductCard,
  SaveToggle,
  ScrollStrip,
  SupplierCard,
  type CardAction,
  type CardGridProps,
  type CardImage,
  type CategoryTileProps,
  type ProductCardProps,
  type SaveToggleProps,
  type SupplierCardProps,
} from "./components/discovery-cards";
export {
  ActiveFilterChips,
  FacetFilterPanel,
  FacetPanelSkeleton,
  FilterSheet,
  NoResultsState,
  ResultsSummary,
  SegmentedControl,
  SortSelect,
  ViewToggle,
  type ActiveFilter,
  type FacetChange,
  type FacetFilterPanelProps,
  type FacetGroup,
  type FacetOption,
  type FilterSheetProps,
  type NoResultsStateProps,
  type ResultsView,
  type SegmentedControlProps,
  type SegmentOption,
  type SortSelectProps,
} from "./components/discovery-filters";
export {
  ImageGallery,
  PriceTierTable,
  StickyActionBar,
  TrustPanel,
  type BarAction,
  type GalleryImage,
  type ImageGalleryProps,
  type PriceTierTableProps,
  type StickyActionBarProps,
  type TrustPanelProps,
} from "./components/product-detail";
export {
  HeroSearch,
  SearchBox,
  SectionHeader,
  type HeroSearchProps,
  type SearchBoxProps,
  type SearchSuggestion,
  type SectionHeaderProps,
} from "./components/discovery-home";

// M3 quoting components A (T3-20). Presentational only: props in, callbacks out; money in minor units, no FX.
export {
  QuotationComparisonTable,
  type ComparedQuotation,
  type QuotationComparisonTableProps,
} from "./components/quotation-compare";
export {
  MoneyField,
  QuotationLineEditor,
  type MoneyFieldProps,
  type QuotationLineEditorProps,
  type QuotationLineValue,
} from "./components/money-field";
export {
  VersionDiff,
  type VersionDiffField,
  type VersionDiffProps,
  type VersionRef,
} from "./components/version-diff";
export {
  DeadlineCountdown,
  ValidityChip,
  useNow,
  type ValidityChipProps,
} from "./components/validity";
export { SummaryRail, type SummaryItem, type SummaryRailProps } from "./components/summary-rail";

// M3 components B (T3-21): threads, inbox, RFQ opportunities, reason dialogs. Props mirror the M3 contract shapes.
export {
  MessageComposer,
  MessageThread,
  type MessageComposerProps,
  type MessageSendPayload,
  type MessageThreadProps,
  type ThreadAttachment,
  type ThreadMessage,
} from "./components/message-thread";
export {
  InboxList,
  InboxListItem,
  type InboxItem,
  type InboxListItemProps,
  type InboxListProps,
} from "./components/inbox-list";
export {
  RfqOpportunityCard,
  RfqOpportunityCardSkeleton,
  type RfqOpportunity,
  type RfqOpportunityCardProps,
} from "./components/rfq-opportunity-card";
export {
  ReasonDialog,
  type ReasonDialogProps,
  type ReasonDialogResult,
} from "./components/reason-dialog";

// M4 order components A (T4-13). Presentational only: props mirror the M4 contract (OrderCore, OrderLine, OrderEvent).
export {
  DisputedChip,
  OrderStatusBadge,
  PaymentStatusBadge,
  ShipmentStatusBadge,
  type OrderStatusBadgeProps,
  type PaymentStatusBadgeProps,
} from "./components/order-status";
export {
  OrderLifecycleStepper,
  type OrderLifecycleStepperProps,
} from "./components/order-lifecycle";
export {
  ActivityTimeline,
  type ActivityEvent,
  type ActivityTimelineProps,
} from "./components/activity-timeline";
export { OrderDeadline, type OrderDeadlineProps } from "./components/order-deadline";
export {
  OrderLinesTable,
  type OrderLineView,
  type OrderLinesTableProps,
} from "./components/order-lines";
export {
  CHECKOUT_STEPS,
  CheckoutStepper,
  SupplierDraftCard,
  type CheckoutStepId,
  type CheckoutStepperProps,
  type SupplierDraftCardProps,
} from "./components/checkout";

// M4 shipment and document components B (T4-14).
export {
  MANUAL_TRACKING_NOTE,
  ShipmentTracker,
  type ShipmentTrackerProps,
  type TrackerEvent,
  type TrackerShipment,
} from "./components/shipment-tracker";
export {
  EMPTY_SHIPMENT_DELAY,
  EMPTY_SHIPMENT_EVENT,
  ShipmentDelayFields,
  ShipmentEventFields,
  type ShipmentDelayFieldsProps,
  type ShipmentEventFieldsProps,
} from "./components/shipment-event-fields";
export {
  DocumentList,
  type DocumentItem,
  type DocumentListProps,
  type DocumentUploadConfig,
} from "./components/document-list";
export {
  DeliveryConfirmDialog,
  type DeliveryConfirmDialogProps,
  type DeliveryConfirmResult,
} from "./components/delivery-confirm-dialog";
export {
  OrderActionDialog,
  type OrderAction,
  type OrderActionDialogProps,
  type OrderActionResult,
} from "./components/order-action-dialog";
export { ExceptionChip, type ExceptionChipProps } from "./components/exception-chip";
export { KpiTile, KpiTileGrid, type KpiTileProps } from "./components/kpi-tile";

// M5 finance, dispute, ticket and SLA components (T5-14). Presentational only; state (SLA, clearance) comes from the
// server / shared predicates, amounts may arrive masked (`masked: true`).
export {
  ClearanceEligibility,
  MaskedAmount,
  SettlementApprovalChip,
  SettlementStatusBadge,
  TwoPersonApprovalBanner,
  type ClearanceEligibilityProps,
  type MaskedAmountProps,
  type TwoPersonApprovalBannerProps,
} from "./components/finance-status";
export {
  DisputeStatusBadge,
  SlaIndicator,
  TicketPriorityBadge,
  TicketStatusBadge,
  type SlaIndicatorProps,
  type TicketPriorityBadgeProps,
} from "./components/case-status";
export {
  EvidenceGallery,
  type EvidenceGalleryProps,
  type EvidenceItem,
} from "./components/evidence-gallery";
export {
  CaseThread,
  type CaseAttachment,
  type CaseMessage,
  type CaseThreadProps,
} from "./components/case-thread";
export { CaseTimeline, type CaseEvent, type CaseTimelineProps } from "./components/case-timeline";
export {
  BarChart,
  ColumnPairChart,
  LineChart,
  type BarChartProps,
  type BarDatum,
  type ColumnPairChartProps,
  type ColumnPairDatum,
  type LineChartProps,
  type LineSeries,
} from "./components/charts";
export { JsonDiff, type JsonDiffProps } from "./components/json-diff";
export {
  NotificationTypeFilter,
  type NotificationTypeFilterProps,
  type NotificationTypeValue,
} from "./components/notification-type-filter";
export {
  QueueBoard,
  type AgentLoad,
  type QueueBoardProps,
  type QueueGroup,
  type QueueTicket,
} from "./components/queue-board";
export {
  KbArticleCard,
  type KbArticleCardProps,
  type KbArticleSummary,
} from "./components/kb-article-card";
export {
  RatingSummary,
  Stars,
  ratingText,
  type RatingSummaryProps,
  type StarsProps,
} from "./components/rating";

// Pure logic (also importable without React).
export * from "./status";
export * from "./lib/toast-store";
export * from "./lib/file-validation";
export * from "./lib/pagination";
export * from "./lib/sort";
export * from "./lib/reorder";
export * from "./lib/rich-text";
export * from "./lib/tree";
export * from "./lib/document-checklist";
export * from "./lib/discovery";
export * from "./lib/responsive-image";
export * from "./lib/quoting";
export * from "./lib/messaging";
export * from "./lib/orders";
export * from "./lib/cases";
export * from "./lib/json-diff";
export * from "./lib/charts";
export { PasswordStrengthMeter, type PasswordStrengthMeterProps } from "./components/password-strength";
