// SEO-17 / D-19: the draft legal texts. They must cover every /legal/:doc page, link only to pages that exist, use
// only the listed founder placeholders, never claim escrow, guarantees or buyer protection (Model A: Tenzen does not
// take, hold or move money), and quote the timings the code enforces.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ORDER_ACCEPTANCE_DAYS, ORDER_AUTO_CONFIRM_DAYS } from "@tenzen/shared";
import { LEGAL_DOCS } from "@/components/content/legal-docs";
import { DISPUTE_APPEAL_DAYS } from "@/server/services/disputes/dto";
import { DISPUTE_AUTO_CLOSE_DAYS } from "@/server/services/disputes/jobs";
import { STORAGE_KEYS } from "./cookies";
import { DISPUTE_APPEAL_DAYS_TEXT, DISPUTE_AUTO_CLOSE_DAYS_TEXT } from "./disputes";
import {
  LEGAL_EFFECTIVE_DATE,
  LEGAL_PLACEHOLDERS,
  LEGAL_TEXTS,
  type LegalBlock,
  type LegalText,
} from ".";

function strings(block: LegalBlock): string[] {
  if (typeof block === "string") return [block];
  if ("list" in block) return [...block.list];
  return block.rows.flatMap((r) => [r.term, r.detail]);
}
function allText(t: LegalText): string[] {
  return [t.summary, ...t.sections.flatMap((s) => [s.heading, ...s.blocks.flatMap(strings)])];
}
const LINK = /\[([^\]]+)\]\(([^)\s]*)\)/g;
const texts = Object.entries(LEGAL_TEXTS);

describe("legal texts", () => {
  it("cover exactly the LEGAL_DOCS pages, each with unique section ids", () => {
    expect(Object.keys(LEGAL_TEXTS).sort()).toEqual(LEGAL_DOCS.map((d) => d.slug).sort());
    for (const [slug, t] of texts) {
      expect(t.sections.length, slug).toBeGreaterThan(2);
      const ids = t.sections.map((s) => s.id);
      expect(new Set(ids).size, slug).toBe(ids.length);
      for (const s of t.sections) expect(s.blocks.length, `${slug}#${s.id}`).toBeGreaterThan(0);
    }
  });

  it("link only to existing legal pages, the Help Center or a section of the same page", () => {
    const pages = new Set([
      ...LEGAL_DOCS.map((d) => `/legal/${d.slug}`),
      "/legal/verification-criteria",
      "/help",
    ]);
    for (const [slug, t] of texts) {
      const ids = new Set(t.sections.map((s) => s.id));
      for (const line of allText(t)) {
        for (const [, , href] of line.matchAll(LINK)) {
          if (href!.startsWith("#")) expect(ids.has(href!.slice(1)), `${slug}: ${href}`).toBe(true);
          else expect(pages.has(href!), `${slug}: ${href}`).toBe(true);
          // A page never links to itself (WF-116: "Other policies" leaves the current page out too).
          expect(href, slug).not.toBe(`/legal/${slug}`);
        }
      }
    }
  });

  it("use only the listed founder placeholders, and the effective date is one of them", () => {
    expect(LEGAL_PLACEHOLDERS).toContain(LEGAL_EFFECTIVE_DATE);
    const allowed = new Set<string>(LEGAL_PLACEHOLDERS);
    const used = new Set<string>();
    for (const [slug, t] of texts) {
      for (const line of allText(t)) {
        for (const m of line.replace(LINK, "").matchAll(/\[[^\]]*\]/g)) {
          expect(allowed.has(m[0]), `${slug}: ${m[0]}`).toBe(true);
          used.add(m[0]);
        }
      }
    }
    // Each listed placeholder is used somewhere (the effective date is rendered by the page itself).
    for (const p of LEGAL_PLACEHOLDERS)
      if (p !== LEGAL_EFFECTIVE_DATE) expect(used.has(p), p).toBe(true);
  });

  it("never claim escrow, guarantees, buyer protection or Trade Assurance (Model A)", () => {
    for (const [slug, t] of texts) {
      for (const line of allText(t)) {
        expect(line, slug).not.toMatch(/trade assurance|buyer protection/i);
        for (const sentence of line.split(/(?<=[.;:])\s+/)) {
          if (/escrow|guarantee/i.test(sentence)) {
            expect(sentence, slug).toMatch(/\b(not|no|never|cannot)\b/i);
          }
        }
      }
    }
    const refund = allText(LEGAL_TEXTS.refund!).join(" ");
    expect(refund).toContain("Tenzen does not issue refunds");
    expect(refund).toContain("paid by the supplier");
  });

  it("quote the timings the order and dispute services enforce", () => {
    expect(DISPUTE_APPEAL_DAYS_TEXT).toBe(DISPUTE_APPEAL_DAYS);
    expect(DISPUTE_AUTO_CLOSE_DAYS_TEXT).toBe(DISPUTE_AUTO_CLOSE_DAYS);
    const supplier = allText(LEGAL_TEXTS["supplier-terms"]!).join(" ");
    expect(supplier).toContain(`within ${ORDER_ACCEPTANCE_DAYS} days`);
    const buyer = allText(LEGAL_TEXTS["buyer-terms"]!).join(" ");
    expect(buyer).toContain(`within ${ORDER_ACCEPTANCE_DAYS} days`);
    expect(buyer).toContain(`within ${ORDER_AUTO_CONFIRM_DAYS} days`);
    const disputes = allText(LEGAL_TEXTS["dispute-resolution"]!).join(" ");
    expect(disputes).toContain(`within ${DISPUTE_APPEAL_DAYS} days`);
    expect(disputes).toContain(`after ${DISPUTE_AUTO_CLOSE_DAYS} days`);
  });

  it("the Cookie Policy lists the browser-storage keys the app really writes", () => {
    const src = (rel: string) =>
      readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), "utf8");
    const owners: Record<keyof typeof STORAGE_KEYS, string> = {
      recentSearches: "shell/recent-searches.ts",
      guestRecentlyViewed: "discovery/guest-recent.ts",
      sidebarCollapsed: "shell/sidebar.tsx",
      slashShortcut: "shell/shortcuts.ts",
      pendingVerification: "auth/pending-verification.ts",
      resumeMarker: "inquiry/resume.ts",
    };
    for (const [k, file] of Object.entries(owners)) {
      expect(src(file), k).toContain(`"${STORAGE_KEYS[k as keyof typeof STORAGE_KEYS]}"`);
    }
  });
});
