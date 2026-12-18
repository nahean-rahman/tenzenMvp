"use client";
// WF-075 System Settings & Localization `/admin/settings/system` (06 §14 System; F-ADM-32, F-ADM-33; SET-01/02, CFG-01;
// M5 scope §9 D12). Rulings: English only (D-04, BR-GEN-16; Bangla / German "Not in V1"); USD + BDT only (D-07;
// EUR "Not in V1"); business-rule values read-only (5 / 7 / 3 days B-16, $50,000 BR-FIN-04, 30 minutes, staff 2FA);
// maintenance mode is the one approved editable value here (BR-ADM-01). Every value comes from SET-01, which reads
// the constants the engines enforce.
import Link from "next/link";
import type { ReactNode } from "react";
import { Badge, Card, CardHeader, Skeleton, tapTarget } from "@tenzen/ui";
import { formatDate } from "@tenzen/shared";
import { LoadFailure, PageHeader, useResource } from "@/components/admin/common/ui";
import { getSettingsSection, type SettingValue, type SettingsSection, type SettingsSectionView } from "./api";
import { SettingsSectionCard } from "./section-form";
import { SettingValueView, publicSource } from "./setting-values";

export interface SystemCaps {
  marketplace: boolean;
  orders: boolean;
  fees: boolean;
  security: boolean;
  supportSettings: boolean;
  currency: boolean;
}

function useSection(section: SettingsSection, enabled: boolean) {
  return useResource(
    () =>
      enabled
        ? getSettingsSection(section)
        : Promise.resolve({ ok: true as const, data: { section, values: [] as SettingValue[] } }),
    [section, enabled],
  );
}

const ready = (r: ReturnType<typeof useSection>): SettingsSectionView | null =>
  r.res.state === "ready" ? r.res.data : null;

const valueOf = (values: readonly SettingValue[] | undefined, key: string) => values?.find((v) => v.key === key);

function SimpleTable({
  caption,
  head,
  rows,
  testId,
}: {
  caption: string;
  head: readonly string[];
  rows: readonly (readonly ReactNode[])[];
  testId: string;
}) {
  return (
    <div className="overflow-x-auto" data-testid={testId}>
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-line">
            {head.map((h) => (
              <th key={h} scope="col" className="t-label-caps px-2 py-2 text-ink-muted uppercase first:pl-0">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line last:border-b-0">
              {r.map((c, j) => (
                <td key={j} className="t-body px-2 py-2 align-top text-ink first:pl-0">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SystemSettingsScreen({ caps }: { caps: SystemCaps }) {
  const next = "/admin/settings/system";
  const system = useSection("system", true);
  const marketplace = useSection("marketplace", caps.marketplace);
  const orders = useSection("orders", caps.orders);
  const fees = useSection("fees", caps.fees);
  const security = useSection("security", caps.security);
  const sys = ready(system);
  const mkt = ready(marketplace);
  const loc = valueOf(sys?.values, "system.localization");
  const currencies = valueOf(mkt?.values, "marketplace.currencies");
  const defaultCurrency = valueOf(mkt?.values, "marketplace.default_currency")?.value;

  const ruleSources: { section: SettingsSection; res: ReturnType<typeof useSection>; keys: string[] }[] = [
    { section: "orders", res: orders, keys: ["orders.auto_cancel_days", "orders.auto_confirm_days", "orders.clearance_days"] },
    { section: "fees", res: fees, keys: ["finance.second_approval_threshold_usd"] },
    { section: "security", res: security, keys: ["security.staff_idle_timeout_minutes", "security.staff_2fa_required"] },
  ];
  const rulesLoading = ruleSources.some((s) => s.res.res.state === "loading");
  const rulesFailed = ruleSources.flatMap((s) => (s.res.res.state === "error" ? [s.res.res] : []))[0] ?? null;
  const ruleRows = ruleSources.flatMap((s) => {
    const data = ready(s.res);
    return s.keys.map((k) => valueOf(data?.values, k)).filter((v): v is SettingValue => Boolean(v));
  });
  const RULE_LABEL: Record<string, string> = {
    "orders.auto_cancel_days": "Unaccepted order auto-cancel",
    "orders.auto_confirm_days": "Delivered auto-confirm",
    "orders.clearance_days": "Clearance eligible after confirmation",
    "finance.second_approval_threshold_usd": "Settlement second approval above",
    "security.staff_idle_timeout_minutes": "Staff session timeout",
    "security.staff_2fa_required": "Staff 2FA",
  };

  const languages = (() => {
    const v = loc?.value as { languages?: unknown } | undefined;
    const on = Array.isArray(v?.languages) ? v.languages.map(String) : ["en"];
    return [
      { name: "English (US)", code: "en", enabled: on.includes("en") },
      { name: "Bangla", code: "bn", enabled: on.includes("bn") },
      { name: "German", code: "de", enabled: on.includes("de") },
    ];
  })();

  return (
    <div className="flex flex-col gap-6" data-testid="system-settings">
      <PageHeader title="System Settings & Localization" subtitle="Platform-wide defaults. Changes are audit-logged." />

      <SettingsSectionCard
        section="system"
        title="System"
        description="Maintenance mode, file size limits and rate limits."
        hideKeys={["system.localization"]}
        next={next}
      />

      {caps.marketplace ? (
        <Card data-testid="system-currencies">
          <CardHeader
            headingLevel="h2"
            title="Currencies"
            subtitle="USD and BDT only in V1."
            actions={
              caps.currency ? (
                <Link href="/admin/settings/currency" className={`t-small font-semibold ${tapTarget}`}>
                  Exchange Rates
                </Link>
              ) : null
            }
          />
          {marketplace.res.state === "loading" ? (
            <Skeleton className="h-24 w-full" />
          ) : marketplace.res.state === "error" ? (
            <LoadFailure
              failure={marketplace.res.failure}
              onRetry={() => void marketplace.reload()}
              resource="the currencies"
              next={next}
            />
          ) : (
            <SimpleTable
              caption="Currencies"
              testId="currencies-table"
              head={["Currency", "Code", "Status", ""]}
              rows={[
                ...(Array.isArray(currencies?.value) ? currencies.value.map(String) : []).map((c) => [
                  c === "USD" ? "US Dollar" : c === "BDT" ? "Bangladeshi Taka" : c,
                  c,
                  <Badge key="s" tone="success">Enabled</Badge>,
                  c === defaultCurrency ? <Badge key="d" tone="info">Default</Badge> : null,
                ]),
                ["Euro", "EUR", <Badge key="s" tone="neutral">Not in V1</Badge>, null],
              ]}
            />
          )}
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card data-testid="system-languages">
          <CardHeader headingLevel="h2" title="Languages" />
          {system.res.state === "loading" ? (
            <Skeleton className="h-24 w-full" />
          ) : system.res.state === "error" ? (
            <LoadFailure
              failure={system.res.failure}
              onRetry={() => void system.reload()}
              resource="the languages"
              next={next}
            />
          ) : (
            <>
              <SimpleTable
                caption="Languages"
                testId="languages-table"
                head={["Language", "Status"]}
                rows={languages.map((l) => [
                  l.name,
                  l.enabled ? <Badge key="s" tone="success">Enabled</Badge> : <Badge key="s" tone="neutral">Not in V1</Badge>,
                ])}
              />
              <p className="t-small mt-3 text-ink-muted">Multi-language UI is out of scope for V1; only English is enabled.</p>
            </>
          )}
        </Card>
        <Card data-testid="system-formats">
          <CardHeader headingLevel="h2" title="Formats" />
          <SimpleTable
            caption="Formats"
            testId="formats-table"
            head={["Format", "Example"]}
            rows={[
              ["Dates", formatDate(new Date(Date.UTC(2026, 10, 24)))],
              ["Money", "Stored in minor units with an ISO currency, e.g. $1,250.00"],
              ["Record IDs", "ORD-, RFQ-, INQ-, QT-, SHP-, TKT-, DSP-, SUP-, BUY-, PRD-, INV-, STL-"],
            ]}
          />
        </Card>
      </div>

      {caps.orders || caps.fees || caps.security ? (
        <Card data-testid="system-business-rules">
          <CardHeader headingLevel="h2" title="Business rules (read-only)" subtitle="Fixed by the approved rules; the platform enforces these values." />
          {rulesLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : rulesFailed ? (
            <LoadFailure
              failure={rulesFailed.failure}
              onRetry={() => {
                for (const src of ruleSources) if (src.res.res.state === "error") void src.res.reload();
              }}
              resource="the business rules"
              next={next}
            />
          ) : (
            <SimpleTable
              caption="Business rules"
              testId="business-rules-table"
              head={["Rule", "Value", "Source"]}
              rows={ruleRows.map((v) => [
                RULE_LABEL[v.key] ?? v.key,
                <span key="v" data-testid={`rule-${v.key}`}>
                  <SettingValueView k={v.key} value={v.value} />
                </span>,
                <span key="s" className="t-small text-ink-muted">
                  {publicSource(v.source)}
                </span>,
              ])}
            />
          )}
        </Card>
      ) : null}

      <Card data-testid="system-related">
        <CardHeader headingLevel="h2" title="Related" />
        <ul className="m-0 flex list-none flex-wrap gap-x-6 gap-y-2 p-0">
          {caps.supportSettings ? (
            <li>
              <Link href="/support/settings">Support Team Settings</Link>
            </li>
          ) : null}
          {caps.security ? (
            <li>
              <Link href="/admin/settings/security">Security settings</Link>
            </li>
          ) : null}
          <li>
            <Link href="/maintenance">Maintenance page preview</Link>
          </li>
        </ul>
      </Card>
    </div>
  );
}
