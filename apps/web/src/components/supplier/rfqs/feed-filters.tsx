"use client";
// The spec 05 §8 filters of the supplier RFQ feed (WF-046): category, destination country, quantity range, deadline,
// buyer country, certifications required, posted date, plus the 05 §8 response status. Built from the M2 discovery
// patterns (FacetFilterPanel for the facets, the same panel inside FilterSheet below 768 px); dates, countries and
// certifications are DS fields under "More filters". Every change applies at once through `onChange` (URL state).
import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  Button,
  Combobox,
  DatePicker,
  FacetFilterPanel,
  FormField,
  Input,
  RFQ_RESPONSE_STATUS,
  type FacetChange,
  type FacetGroup,
  type FacetOption,
} from "@tenzen/ui";
import { SUPPLIER_RFQ_RESPONSE_STATUSES } from "@tenzen/shared";
import type { FeedFilters, ResponseStatus } from "./feed-query";

export interface CategoryOption extends FacetOption {
  /** The slug (URL / API value). */
  value: string;
}

export interface CountryOption {
  value: string;
  label: string;
}

const RESPONSE_OPTIONS: FacetOption[] = SUPPLIER_RFQ_RESPONSE_STATUSES.map((s) => ({
  value: s,
  label: RFQ_RESPONSE_STATUS[s].label,
}));

export function FeedFilterPanel({
  filters,
  onChange,
  onClearAll,
  activeCount,
  categories,
  countries,
  hideTitle,
}: {
  filters: FeedFilters;
  onChange: (next: FeedFilters) => void;
  onClearAll: () => void;
  activeCount: number;
  categories: readonly CategoryOption[];
  countries: readonly CountryOption[];
  hideTitle?: boolean;
}) {
  const [cert, setCert] = useState("");
  const groups: FacetGroup[] = [
    {
      kind: "radio",
      id: "category",
      label: "Category",
      options: categories,
      selected: filters.category,
      anyLabel: "All categories",
      limit: 8,
      defaultOpen: true,
    },
    {
      kind: "range",
      id: "quantity",
      label: "Quantity",
      min: filters.quantityMin,
      max: filters.quantityMax,
      decimals: 0,
      noun: "quantity",
      defaultOpen: true,
    },
    {
      kind: "checkbox",
      id: "responseStatus",
      label: "Response status",
      options: RESPONSE_OPTIONS,
      selected: filters.responseStatus,
      limit: 4,
    },
  ];

  const facetChange = (c: FacetChange) => {
    if (c.kind === "radio" && c.groupId === "category") {
      onChange({ ...filters, category: c.value });
    } else if (c.kind === "range") {
      onChange({
        ...filters,
        quantityMin: c.min === null ? null : Math.max(1, Math.round(c.min)),
        quantityMax: c.max === null ? null : Math.max(1, Math.round(c.max)),
      });
    } else if (c.kind === "checkbox") {
      const v = c.value as ResponseStatus;
      const rest = filters.responseStatus.filter((s) => s !== v);
      onChange({ ...filters, responseStatus: c.checked ? [...rest, v] : rest });
    }
  };

  const addCert = (e: FormEvent) => {
    e.preventDefault();
    const v = cert.trim().slice(0, 80);
    if (!v) return;
    setCert("");
    if (filters.certifications.includes(v) || filters.certifications.length >= 20) return;
    onChange({ ...filters, certifications: [...filters.certifications, v] });
  };

  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="rfq-filters">
      <FacetFilterPanel
        groups={groups}
        onChange={facetChange}
        onClearAll={onClearAll}
        activeCount={activeCount}
        countNoun="RFQs"
        headingLevel={2}
        {...(hideTitle ? { hideTitle: true } : {})}
      />
      <fieldset className="flex min-w-0 flex-col gap-4 border-t border-line pt-4">
        <legend className="t-h4 float-left mb-1 w-full text-ink">More filters</legend>
        <FormField label="Destination country" className="clear-left">
          <Combobox
            options={countries}
            value={filters.destinationCountry}
            onValueChange={(v) => onChange({ ...filters, destinationCountry: v })}
            placeholder="Any country"
          />
        </FormField>
        <FormField label="Buyer country">
          <Combobox
            options={countries}
            value={filters.buyerCountry}
            onValueChange={(v) => onChange({ ...filters, buyerCountry: v })}
            placeholder="Any country"
          />
        </FormField>
        <FormField label="Deadline on or before">
          <DatePicker
            value={filters.deadlineBefore ?? ""}
            onValueChange={(v) => onChange({ ...filters, deadlineBefore: v || null })}
            data-testid="rfq-filter-deadline"
          />
        </FormField>
        <FormField label="Posted on or after">
          <DatePicker
            value={filters.postedAfter ?? ""}
            onValueChange={(v) => onChange({ ...filters, postedAfter: v || null })}
            data-testid="rfq-filter-posted"
          />
        </FormField>
        <form
          onSubmit={addCert}
          className="flex items-end gap-2"
          aria-label="Add a certification filter"
        >
          <FormField
            label="Certification required"
            hint="Add one at a time, for example GOTS."
            className="min-w-0 flex-1"
          >
            <Input
              value={cert}
              maxLength={80}
              onChange={(e) => setCert(e.target.value)}
              data-testid="rfq-filter-certification"
            />
          </FormField>
          <Button type="submit" variant="outline" iconLeft={<Plus aria-hidden="true" size={16} />}>
            Add
          </Button>
        </form>
      </fieldset>
    </div>
  );
}
