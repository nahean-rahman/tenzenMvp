/**
 * Server-render checks for the M3 quoting components A (T3-20). The unit project runs in node (no DOM), so these
 * assert static structure, text and ARIA; interaction is covered by e2e/design-system/quoting.spec.ts.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MoneyField, QuotationLineEditor } from "./money-field";
import { QuotationComparisonTable, type ComparedQuotation } from "./quotation-compare";
import { StepPreview, Stepper } from "./stepper";
import { SummaryRail } from "./summary-rail";
import { DeadlineCountdown, ValidityChip } from "./validity";
import { VersionDiff } from "./version-diff";
import { FormField } from "./field";

const noop = () => undefined;
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;
const NOW = Date.parse("2026-11-30T12:00:00Z");
const pieces = { one: "Piece", other: "Pieces" };

const q = (over: Partial<ComparedQuotation>): ComparedQuotation => ({
  id: "QT-55102",
  supplier: { name: "Ananta Apparels", verificationLevel: "audited" },
  status: "submitted",
  currency: "USD",
  unitPriceMinor: 108n,
  totalMinor: 2160000n,
  unit: pieces,
  moq: 5000,
  leadTimeDays: 35,
  incoterm: "FOB",
  port: "Chattogram",
  paymentTerms: "T/T 30/70",
  validUntil: "2026-12-12",
  ...over,
});
const three = [
  q({}),
  q({
    id: "QT-55108",
    supplier: { name: "Dhaleshwari Knit Composite", verificationLevel: "verified" },
    unitPriceMinor: 114n,
    totalMinor: 2280000n,
    leadTimeDays: 30,
  }),
  q({
    id: "QT-55111",
    supplier: { name: "Rupsha Jute Mills", verificationLevel: "verified_exporter" },
    unitPriceMinor: 119n,
    totalMinor: 2380000n,
    leadTimeDays: 28,
    responseRate: "96%",
    version: 2,
    status: "revised",
  }),
];

describe("QuotationComparisonTable", () => {
  const html = renderToStaticMarkup(
    h(QuotationComparisonTable, {
      quotations: three,
      now: NOW,
      renderActions: (x) => h("button", { type: "button" }, `Accept quotation ${x.id}`),
    }),
  );
  it("is a captioned table in a named, focusable scroll region with column and row headers", () => {
    expect(html).toMatch(/role="region"[^>]*aria-labelledby="[^"]+"[^>]*tabindex="0"/);
    expect(html).toContain("<caption");
    // sr-only text in cells is position:absolute; the scroll box must contain it or the page scrolls sideways.
    expect(html).toMatch(/role="region"[^>]*class="relative\b/);
    expect(html).toContain("Quotation comparison, 3 quotations");
    expect(count(html, /<th scope="col"/g)).toBe(3);
    expect(count(html, /<th scope="row"/g)).toBe(15); // 14 criteria + Actions
    expect(html).toContain('data-columns="3"');
    expect(html).toMatch(/<th scope="row" class="[^"]*\bsticky\b[^"]*left-0/);
  });
  it("shows verification badges per BR-VER-14, QT ids, versions and statuses", () => {
    expect(html).toContain("Audited Factory");
    expect(html).toContain("Verified Exporter");
    expect(html).toMatch(/>Verified</);
    expect(html).toContain("QT-55111");
    expect(html).toContain(">v2<");
    expect(html).toContain("Revised");
  });
  it("marks Lowest on unit and total price and Fastest on lead time, in slate-blue with text (BR-QT-10)", () => {
    expect(count(html, /data-best="Lowest"/g)).toBe(2);
    expect(count(html, /data-best="Fastest"/g)).toBe(1);
    expect(html).toMatch(/data-best="Lowest"[^>]*>.*?>Lowest<\/span>.*?\$1\.08/);
    expect(html).toMatch(/data-best="Fastest"[^>]*>.*?28 days/);
    expect(html).not.toMatch(/data-best[^>]*class="[^"]*orange/);
    expect(count(html, /bg-slate-teal-50/g)).toBe(3);
    expect(html).not.toContain("Best rated");
    expect(html).not.toContain("Rating");
  });
  it("renders missing metrics as — with sr text, and the actions row", () => {
    expect(html).toContain(
      '<span aria-hidden="true">—</span><span class="sr-only">Not available</span>',
    );
    expect(html).toContain("96%");
    expect(html).toContain("Accept quotation QT-55108");
  });
  it("shows the validity date with a countdown (BR-QT-13)", () => {
    expect(html).toContain('<time dateTime="2026-12-12">12 Dec 2026</time>');
    expect(html).toContain("13 days left");
  });
  it("marks no Lowest price when currencies differ, and says why", () => {
    const mixed = renderToStaticMarkup(
      h(QuotationComparisonTable, {
        quotations: [
          q({}),
          q({ id: "QT-2", currency: "BDT", unitPriceMinor: 13000n, totalMinor: 260000000n }),
        ],
        now: NOW,
      }),
    );
    expect(mixed).not.toContain('data-best="Lowest"');
    expect(mixed).toContain("different currencies (USD, BDT)");
    expect(mixed).toMatch(/role="region"[^>]*aria-describedby="[^"]+"/);
  });
  it("has empty, one-only, more-than-four and loading states", () => {
    expect(renderToStaticMarkup(h(QuotationComparisonTable, { quotations: [] }))).toContain(
      "Select quotations to compare",
    );
    expect(renderToStaticMarkup(h(QuotationComparisonTable, { quotations: [q({})] }))).toContain(
      "Select one more quotation to compare",
    );
    const five = renderToStaticMarkup(
      h(QuotationComparisonTable, {
        quotations: [1, 2, 3, 4, 5].map((n) => q({ id: `QT-${n}` })),
        now: NOW,
      }),
    );
    expect(count(five, /<th scope="col"/g)).toBe(4);
    expect(five).toContain("Showing 4 of 5 selected quotations");
    const loading = renderToStaticMarkup(
      h(QuotationComparisonTable, { quotations: three, loading: true }),
    );
    expect(loading).toContain('role="status"');
    expect(loading).toContain("Loading quotations");
  });
});

describe("MoneyField and QuotationLineEditor", () => {
  it("money field is a decimal text input with the ISO code linked as a description", () => {
    const html = renderToStaticMarkup(
      h(FormField, {
        label: "Unit price",
        children: h(MoneyField, { currency: "USD", valueMinor: 123450n, onValueChange: noop }),
      }),
    );
    expect(html).toContain('inputMode="decimal"');
    expect(html).toContain('value="1,234.50"');
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)![1]!;
    const codeId = /<span id="([^"]+)"[^>]*>USD<\/span>/.exec(html)![1]!;
    expect(describedBy.split(" ")).toContain(codeId);
    expect(html).toMatch(/<label[^>]*for="([^"]+)"[\s\S]*<input[^>]*id="\1"/);
  });
  it("line editor computes quantity × unit price in minor units (BR-QT-08)", () => {
    const html = renderToStaticMarkup(
      h(QuotationLineEditor, {
        value: { quantity: 1500, unitPriceMinor: 920n },
        onChange: noop,
        currency: "USD",
        unit: pieces,
      }),
    );
    expect(html).toContain("<fieldset");
    expect(html).toContain("<legend");
    expect(html).toContain("Unit price (per Piece)");
    expect(html).toContain('value="1,500"');
    expect(html).toMatch(/data-testid="quotation-total"[^>]*>\$13,800\.00</);
    expect(html).toContain("Calculated automatically: 1,500 × $9.20");
    expect(html).not.toContain("Freight");
  });
  it("adds the freight line only when enabled (BR-QT-11 proposed) and shows — while incomplete", () => {
    const html = renderToStaticMarkup(
      h(QuotationLineEditor, {
        value: { quantity: 1500, unitPriceMinor: 920n, freightMinor: 115000n },
        onChange: noop,
        currency: "USD",
        unit: pieces,
        showFreight: true,
        freightLabel: "Freight (DAP)",
      }),
    );
    expect(html).toContain("Freight (DAP)");
    expect(html).toMatch(/data-testid="quotation-total"[^>]*>\$14,950\.00</);
    const empty = renderToStaticMarkup(
      h(QuotationLineEditor, {
        value: { quantity: null, unitPriceMinor: null },
        onChange: noop,
        currency: "BDT",
        unit: "Kg",
        errors: { quantity: "Enter a quantity." },
      }),
    );
    expect(empty).toMatch(/data-testid="quotation-total"[^>]*>—</);
    expect(empty).toContain("Enter a quantity and unit price to see the total.");
    expect(empty).toContain('role="alert"');
    expect(empty).toContain('aria-invalid="true"');
  });
});

describe("ValidityChip and DeadlineCountdown", () => {
  it("states date and countdown in text, tone as data", () => {
    const ok = renderToStaticMarkup(h(ValidityChip, { until: "2026-12-12", now: NOW }));
    expect(ok).toContain("Valid until ");
    expect(ok).toContain("13 days left");
    expect(ok).toContain('data-deadline-tone="ok"');
    const soon = renderToStaticMarkup(h(ValidityChip, { until: "2026-12-02", now: NOW }));
    expect(soon).toContain('data-deadline-tone="soon"');
    expect(soon).toContain('data-tone="warning"');
    const expired = renderToStaticMarkup(h(ValidityChip, { until: "2026-11-29", now: NOW }));
    expect(expired).toContain("Expired");
    expect(expired).toContain("29 Nov 2026");
    expect(renderToStaticMarkup(h(ValidityChip, { until: "garbage", now: NOW }))).toBe("");
  });
  it("is not a live region (no ticking announcements)", () => {
    const html = renderToStaticMarkup(
      h(DeadlineCountdown, { until: "2026-11-30T18:00:00Z", now: NOW }),
    );
    expect(html).not.toContain("aria-live");
    expect(html).toContain("Quote deadline");
    expect(html).toContain("6 h left");
    expect(html).toContain('data-deadline-tone="urgent"');
  });
});

describe("SummaryRail", () => {
  const html = renderToStaticMarkup(
    h(SummaryRail, {
      title: "RFQ Summary",
      items: [
        { label: "Product", value: "Organic Cotton Tote Bag" },
        { label: "Incoterm", value: null },
      ],
      total: { label: "Est. Total", value: "$22,000.00" },
      note: "After you submit, the RFQ is published.",
    }),
  );
  it("is a labelled aside with a description list, empty values as Not set", () => {
    expect(html).toMatch(/^<aside aria-labelledby="([^"]+)"/);
    expect(html).toContain(">RFQ Summary</h2>");
    expect(count(html, /<dt/g)).toBe(3);
    expect(html).toContain("Not set");
    expect(html).toContain("$22,000.00");
  });
  it("collapses below 768 px behind a disclosure that names the total", () => {
    expect(html).toMatch(/<button type="button" aria-expanded="false" aria-controls="[^"]+"/);
    expect(html).toContain("Show RFQ Summary");
    expect(html).toContain("Est. Total: $22,000.00");
  });
  it("has a loading state", () => {
    const loading = renderToStaticMarkup(
      h(SummaryRail, { title: "RFQ Summary", items: [], loading: true }),
    );
    expect(loading).toContain('role="status"');
    expect(loading).toContain("Loading RFQ Summary");
  });
});

describe("VersionDiff (extends FieldDiff)", () => {
  const fields = [
    { key: "unit", label: "Unit price", from: "$1.19", to: "$1.12" },
    { key: "lead", label: "Lead time", from: "28 days", to: "28 days" },
    { key: "pay", label: "Payment terms", from: "T/T 30/70", to: "L/C at sight" },
  ];
  it("shows changed fields with version labels in del/ins and hides unchanged behind a toggle", () => {
    const html = renderToStaticMarkup(
      h(VersionDiff, {
        recordId: "QT-55111",
        from: { version: 1 },
        to: { version: 2, submittedAt: "2026-11-28T10:00:00Z" },
        fields,
      }),
    );
    expect(html).toContain("Changes from version 1 to version 2");
    expect(html).toContain("2 fields changed");
    expect(html).toContain('aria-label="Changes from version 1 to version 2, QT-55111"');
    expect(count(html, /<del/g)).toBe(2);
    expect(count(html, /<ins/g)).toBe(2);
    expect(html).toContain("Version 1");
    expect(html).toContain("Version 2");
    expect(html).not.toContain(">Lead time");
    expect(html).toMatch(/aria-expanded="false"[^>]*>Show unchanged fields \(1\)/);
    expect(html).toContain("28 Nov 2026");
  });
  it("has no-change, loading and error states", () => {
    const same = renderToStaticMarkup(
      h(VersionDiff, {
        recordId: "QT-1",
        from: { version: 1 },
        to: { version: 2 },
        fields: [fields[1]!],
      }),
    );
    expect(same).toContain("No fields changed in version 2");
    expect(
      renderToStaticMarkup(
        h(VersionDiff, {
          recordId: "QT-1",
          from: { version: 1 },
          to: { version: 2 },
          fields,
          loading: true,
        }),
      ),
    ).toContain("Loading version changes");
    const err = renderToStaticMarkup(
      h(VersionDiff, {
        recordId: "QT-1",
        from: { version: 1 },
        to: { version: 2 },
        fields,
        error: "Please try again.",
        onRetry: noop,
      }),
    );
    expect(err).toContain('role="alert"');
    expect(err).toContain("Try Again");
  });
});

describe("Stepper (4 steps + preview, CTO D1) and StepPreview", () => {
  const steps = [
    { id: "product", label: "Product" },
    { id: "quantity", label: "Quantity & price" },
    { id: "delivery", label: "Delivery & shipping" },
    { id: "payment", label: "Payment & visibility" },
  ];
  it("keeps the default rendering (labelled section, ordered list, aria-current)", () => {
    const html = renderToStaticMarkup(h(Stepper, { steps, current: 1 }));
    expect(html).toMatch(/^<section aria-label="Progress">/);
    expect(count(html, /<li/g)).toBe(4);
    expect(count(html, /aria-current="step"/g)).toBe(1);
    expect(html).toContain("(current step)");
    expect(html).not.toContain("<button");
  });
  it("adds a Preview stage and makes only completed steps buttons", () => {
    const html = renderToStaticMarkup(
      h(Stepper, {
        steps,
        current: 4,
        previewLabel: "Preview",
        onStepSelect: noop,
        mobile: "compact",
      }),
    );
    expect(count(html, /<li/g)).toBe(5);
    expect(html).toMatch(/<li aria-current="step" data-preview="true"/);
    expect(count(html, /<button/g)).toBe(4);
    expect(html).toContain('aria-label="Go to step 1: Product (completed)"');
    expect(html).toContain('data-testid="stepper-compact"');
    expect(html).toContain("max-md:hidden");
    const mid = renderToStaticMarkup(
      h(Stepper, {
        steps,
        current: 1,
        previewLabel: "Preview",
        onStepSelect: noop,
        mobile: "compact",
      }),
    );
    expect(count(mid, /<button/g)).toBe(1);
    expect(mid).toContain("Step 2 of 4");
  });
  it("preview sections have headings, a dl and an Edit control named by the section", () => {
    const html = renderToStaticMarkup(
      h(StepPreview, {
        sections: [
          {
            id: "product",
            title: "Product",
            items: [
              { label: "Product name", value: "Tote" },
              { label: "Sample required", value: null },
            ],
            onEdit: noop,
          },
          {
            id: "quantity",
            title: "Quantity & price",
            items: [{ label: "Quantity", value: "20,000 Pieces" }],
            editHref: "?step=2",
          },
        ],
      }),
    );
    expect(count(html, /<section aria-labelledby=/g)).toBe(2);
    expect(html).toContain('<h2 id="preview-product-h"');
    expect(html).toContain('Edit<span class="sr-only"> Product</span>');
    expect(html).toContain('href="?step=2"');
    expect(html).toContain("Not set");
  });
});
