// Public-page metadata helpers (ADR-007 §2–§3). Every absolute URL comes from primaryBaseUrl() (APP_BASE_URL, else the
// Vercel branch URL, else localhost): never from the request Host header and never a hard-coded tenzen.shop.
// Staging noindex is not decided here: proxy.ts sends `X-Robots-Tag: noindex, nofollow` on every non-production
// response (BR-MKT-04); `robots` below only adds the per-page ADR-007 §4 rule (filtered listings are noindex, follow).
import type { Metadata } from "next";
import { primaryBaseUrl } from "../base-url";

/** Absolute URL of a site path (`/c/jute?page=2`) on this deployment's public origin. */
export function absoluteUrl(path: string): string {
  return new URL(path, `${primaryBaseUrl()}/`).toString();
}

/** Plain-text meta description, at most 160 characters (ADR-007 §3), cut on a word boundary. */
export function metaDescription(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= 160) return flat;
  const cut = flat.slice(0, 159);
  const space = cut.lastIndexOf(" ");
  return `${(space > 100 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

export interface PublicPageMeta {
  /** Page title without the site suffix. */
  title: string;
  description: string;
  /** Canonical path (bare path, plus `?page=N` for N > 1 on listings). */
  canonicalPath: string;
  /** ADR-007 §4: filtered / sorted listing views are `noindex, follow` with the unfiltered canonical. */
  noindexFollow?: boolean;
}

/** Title, description, canonical and Open Graph for a public page (ADR-007 §3). */
export function publicMetadata({
  title,
  description,
  canonicalPath,
  noindexFollow,
}: PublicPageMeta): Metadata {
  const fullTitle = `${title} | Tenzen.shop`;
  const desc = metaDescription(description);
  const url = absoluteUrl(canonicalPath);
  return {
    title: fullTitle,
    description: desc,
    alternates: { canonical: url },
    openGraph: {
      title: fullTitle,
      description: desc,
      url,
      siteName: "Tenzen.shop",
      type: "website",
    },
    ...(noindexFollow ? { robots: { index: false, follow: true } } : {}),
  };
}
