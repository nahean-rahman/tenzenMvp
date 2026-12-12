"use client";
import Link from "@/components/link";
import { CardGrid, RatingSummary, RecordId, SupplierCard, VerificationBadge, metricText } from "@tenzen/ui";
import { SendInquiryButton, useInquiryAction, type InquiryTarget } from "@/components/inquiry";
import { SaveButton } from "./save-actions";
import { PRIORITY_SUPPLIER_CARDS } from "./priority";
import {
  supplierCardProps,
  supplierHref,
  supplierPlace,
  type SupplierCardDto,
} from "./catalog-view";

// WF-008 directory results (also WF-011 featured cards): supplier cards (spec 04 §4) with the save heart (SAVE-01..03
// through SavedItemsProvider), Send Inquiry (INQ-01 through InquiryProvider: guests get the sign-in prompt and resume,
// viewers / supplier-only / staff see it disabled with the reason) and View Profile; or the list view table.

export function inquiryTargetOf(s: Pick<SupplierCardDto, "id" | "name" | "slug">): InquiryTarget {
  return { supplier: { id: s.id, name: s.name, href: supplierHref(s) } };
}

function SupplierResultCard({
  s,
  headingLevel,
  priority,
}: {
  s: SupplierCardDto;
  headingLevel: 2 | 3;
  priority: boolean;
}) {
  const props = supplierCardProps(s);
  const inquiry = useInquiryAction(inquiryTargetOf(s));
  return (
    <SupplierCard
      {...props}
      priority={priority}
      headingLevel={headingLevel}
      linkComponent={Link}
      saveSlot={<SaveButton type="supplier" id={s.id} name={s.name} />}
      primaryAction={inquiry}
      secondaryAction={{ label: "View Profile", href: props.href }}
    />
  );
}

/** Supplier cards in the responsive grid (1 / 2 / 3 columns by the grid's own width). */
export function SupplierCardGrid({
  items,
  label,
  headingLevel = 3,
  testId = "supplier-results",
  priority = false,
}: {
  items: readonly SupplierCardDto[];
  label: string;
  headingLevel?: 2 | 3;
  testId?: string;
  /** The grid is the page's first content (WF-008): its first covers load eagerly (PERF B2). */
  priority?: boolean;
}) {
  return (
    <div data-testid={testId} data-view="grid">
      <CardGrid kind="suppliers" label={label}>
        {items.map((s, i) => (
          <SupplierResultCard
            key={s.id}
            s={s}
            headingLevel={headingLevel}
            priority={priority && i < PRIORITY_SUPPLIER_CARDS}
          />
        ))}
      </CardGrid>
    </div>
  );
}

const cell = "px-3 py-3 text-left align-top";

/**
 * WF-008 list view: one row per supplier (name + SUP- id, main categories, verification, location, rating (BR-ORD-26,
 * "—" while FF_SUPPLIER_REVIEWS is off or without reviews), response metrics
 * "—" while FF_SUPPLIER_METRICS is off, Send Inquiry). The table scrolls inside its own focusable frame on narrow
 * screens, never the page.
 */
export function SupplierTable({
  items,
  label,
}: {
  items: readonly SupplierCardDto[];
  label: string;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="relative overflow-x-auto rounded-lg border border-line bg-surface focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
      data-testid="supplier-results"
      data-view="list"
    >
      <table className="w-full min-w-[760px] border-collapse">
        <caption className="sr-only">{label}</caption>
        <thead className="bg-surface-raised">
          <tr className="t-label-caps text-ink-muted">
            <th scope="col" className={cell}>
              Supplier
            </th>
            <th scope="col" className={cell}>
              Main categories
            </th>
            <th scope="col" className={cell}>
              Verification
            </th>
            <th scope="col" className={cell}>
              Location
            </th>
            <th scope="col" className={cell}>
              Rating
            </th>
            <th scope="col" className={cell}>
              Response rate
            </th>
            <th scope="col" className={cell}>
              Response time
            </th>
            <th scope="col" className={cell}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((s) => {
            const props = supplierCardProps(s);
            return (
              <tr
                key={s.id}
                className="t-body border-t border-line text-ink"
                data-testid="supplier-row"
              >
                <th scope="row" className={`${cell} font-normal`}>
                  <span className="flex flex-col gap-0.5">
                    <Link
                      href={props.href}
                      className="t-body-strong rounded-sm text-ink underline underline-offset-2 hover:decoration-2 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
                    >
                      {s.name}
                    </Link>
                    <RecordId id={s.id} className="text-ink-muted" />
                  </span>
                </th>
                <td className={cell}>{props.mainCategories?.join(", ") || "—"}</td>
                <td className={cell}>
                  <VerificationBadge level={props.verificationLevel} />
                </td>
                <td className={cell}>{supplierPlace(s) ?? "—"}</td>
                <td className={cell} data-testid="supplier-row-rating">
                  {s.rating ? (
                    <RatingSummary rating={s.rating} variant="compact" />
                  ) : (
                    <>
                      —<span className="sr-only"> (no rating)</span>
                    </>
                  )}
                </td>
                <td className={cell}>
                  {metricText(props.responseRate)}
                  {props.responseRate == null ? (
                    <span className="sr-only"> (not available yet)</span>
                  ) : null}
                </td>
                <td className={cell}>
                  {metricText(props.responseTime)}
                  {props.responseTime == null ? (
                    <span className="sr-only"> (not available yet)</span>
                  ) : null}
                </td>
                <td className={`${cell} text-right`}>
                  <SendInquiryButton
                    target={inquiryTargetOf(s)}
                    variant="outline"
                    size="sm"
                    icon={false}
                    aria-label={`Send Inquiry to ${s.name}`}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
