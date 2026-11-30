"use client";
import { Check, ChevronDown, Globe } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@tenzen/ui";
import type { CurrencyCode } from "./types";

const CURRENCY_NAME: Record<CurrencyCode, string> = { USD: "US dollar", BDT: "Bangladeshi taka" };
const REGION_SETTINGS = "/buyer/settings/region";

/**
 * "EN · USD" region control (WF-110). Language is locked to English (D-04). The currency preference is saved in
 * account settings (ME-03, WF-029), so picking another currency opens that page (signing in first if needed).
 */
export function RegionMenu({
  currency,
  currencies,
  signedIn,
}: {
  currency: CurrencyCode;
  currencies: CurrencyCode[];
  signedIn: boolean;
}) {
  const router = useRouter();
  const settings = signedIn
    ? REGION_SETTINGS
    : `/auth/sign-in?${new URLSearchParams({ next: REGION_SETTINGS }).toString()}`;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        data-testid="region-menu-trigger"
        className="t-body-strong inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md px-2 text-ink hover:bg-neutral-100 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
      >
        <Globe aria-hidden="true" size={18} />
        <span>EN · {currency}</span>
        <span className="sr-only">, language English, currency {currency}</span>
        <ChevronDown aria-hidden="true" size={14} className="text-ink-muted" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        <DropdownMenuLabel className="uppercase">Language</DropdownMenuLabel>
        <DropdownMenuItem disabled aria-current="true">
          <Check aria-hidden="true" size={16} />
          English
          <span className="t-small ml-auto text-ink-muted">Only language at launch</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="uppercase">Currency</DropdownMenuLabel>
        {currencies.map((c) => (
          <DropdownMenuItem
            key={c}
            aria-current={c === currency ? "true" : undefined}
            onSelect={() => {
              if (c !== currency) router.push(settings);
            }}
          >
            {c === currency ? (
              <Check aria-hidden="true" size={16} />
            ) : (
              <span aria-hidden="true" className="inline-block w-4" />
            )}
            {c}
            <span className="t-small ml-auto text-ink-muted">{CURRENCY_NAME[c]}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
