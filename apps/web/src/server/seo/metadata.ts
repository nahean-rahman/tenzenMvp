// Public-page metadata helpers (ADR-007 §2–§3). Every absolute URL comes from primaryBaseUrl() (APP_BASE_URL, else the
// Vercel branch URL, else localhost): never from the request Host header and never a hard-coded tenzen.shop.
// Robots (ADR-007 §4–§5): isNoindex() drives robots.txt, the proxy's `X-Robots-Tag` header and the page robots meta.
// While it is true (every APP_ENV other than production, BR-MKT-04) every page says `noindex, nofollow`, overriding
// the per-page rule; in production the per-page rule applies (filtered / sorted listings and notice pages are
// `noindex, follow`; private workspaces are always `noindex, nofollow`).
import type { Metadata } from "next";
import { isNoindex } from "@/robots-noindex";
import { primaryBaseUrl } from "../base-url";

export const SITE_NAME = "Tenzen.shop";

/** The robots meta for a page: the staging override first, then the page's own ADR-007 §4 rule. */
export function pageRobots(
  rule: "index" | "noindex-follow" | "private" = "index",
): Metadata["robots"] {
  if (isNoindex() || rule === "private") return { index: false, follow: false };
  if (rule === "noindex-follow") return { index: false, follow: true };
  return undefined;
}

/** Metadata for a private (signed-in, onboarding, staff) page: a title and `noindex, nofollow` in every environment. */
export function privateMetadata(title: string): Metadata {
  return { title: `${title} | ${SITE_NAME}`, robots: pageRobots("private") };
}

/** Metadata for a not-found / error variant of a public page: a title, no canonical, never indexed. */
export function notFoundMetadata(title = "Page not found"): Metadata {
  return { title: `${title} | ${SITE_NAME}`, robots: pageRobots("noindex-follow") };
}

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
  /** Open Graph image: an absolute URL or a site path (made absolute here). */
  image?: { url: string; alt: string } | null;
}

/** Title, description, canonical and Open Graph for a public page (ADR-007 §3). */
export function publicMetadata({
  title,
  description,
  canonicalPath,
  noindexFollow,
  image,
}: PublicPageMeta): Metadata {
  const fullTitle = `${title} | ${SITE_NAME}`;
  const desc = metaDescription(description);
  const url = absoluteUrl(canonicalPath);
  const robots = pageRobots(noindexFollow ? "noindex-follow" : "index");
  return {
    title: fullTitle,
    description: desc,
    alternates: { canonical: url },
    openGraph: {
      title: fullTitle,
      description: desc,
      url,
      siteName: SITE_NAME,
      type: "website",
      ...(image
        ? {
            images: [
              {
                url: image.url.startsWith("/") ? absoluteUrl(image.url) : image.url,
                alt: image.alt,
              },
            ],
          }
        : {}),
    },
    ...(robots ? { robots } : {}),
  };
}

/**
 * ADR-007 §4 canonical for an indexable listing (`/c/:category/:sub?`, `/suppliers`, `/collections/:slug`, `/help`):
 * the bare path, plus `?page=N` for N > 1 (each page is self-canonical). Any other non-empty parameter (filters, sort,
 * `view`, `pageSize`, `currency`, search) makes the view `noindex, follow` with the unfiltered canonical.
 */
export function listingCanonical(
  path: string,
  query: Record<string, string | string[] | undefined>,
): { canonicalPath: string; noindexFollow: boolean } {
  const keys = Object.keys(query).filter((k) => {
    const v = query[k];
    return v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0);
  });
  const raw = query.page;
  const page = typeof raw === "string" && /^\d{1,6}$/.test(raw) ? Number(raw) : 1;
  const onlyPage = keys.every((k) => k === "page");
  return {
    canonicalPath: onlyPage && page > 1 ? `${path}?page=${page}` : path,
    noindexFollow: !onlyPage,
  };
}
