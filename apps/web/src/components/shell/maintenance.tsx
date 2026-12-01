import { Wrench } from "lucide-react";
import Link from "@/components/link";
import { formatUntil } from "./format";
import type { PublicConfig } from "./types";

/** WF-124 banner shown on every shell while CFG-01 reports maintenance (BR-ADM-01: data stays safe). */
export function MaintenanceBanner({ config }: { config: PublicConfig | null }) {
  const m = config?.maintenance;
  if (!m?.enabled) return null;
  const until = m.until ? formatUntil(m.until) : "";
  return (
    <div
      role="status"
      data-testid="maintenance-banner"
      className="border-b border-caution bg-caution-tint text-ink"
    >
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 md:px-8">
        <Wrench aria-hidden="true" size={16} className="shrink-0 text-caution" />
        <p className="t-body min-w-0 flex-1">
          <strong>Scheduled maintenance.</strong>{" "}
          {m.message ?? "Some features may be briefly unavailable."}
          {until ? ` Expected back by ${until}.` : ""}
        </p>
        <Link
          href="/maintenance"
          className="t-body-strong rounded-sm text-ink underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
        >
          See details
        </Link>
      </div>
    </div>
  );
}
