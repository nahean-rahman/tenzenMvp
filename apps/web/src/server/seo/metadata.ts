// Public-page metadata helpers (ADR-007 §2–§3). Every absolute URL comes from primaryBaseUrl() (APP_BASE_URL, else the
// Vercel branch URL, else localhost): never from the request Host header and never a hard-coded tenzen.shop.
// Robots (ADR-007 §4–§5): isNoindex() drives robots.txt, the proxy's `X-Robots-Tag` header and the page robots meta.
// While it is true (every APP_ENV other than production, BR-MKT-04) every page says `noindex, nofollow`, overriding
// the per-page rule; in production the per-page rule applies (filtered / sorted listings and notice pages are
// `noindex, follow`; private workspaces are always `noindex, nofollow`).
import type { Metadata } from "next";
import { isPublicFileUrl, renditionUrl } from "@tenzen/ui/responsive-image";
import { isNoindex } from "@/robots-noindex";
import { getEnv } from "@/env";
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

/**
 * Metadata for a public page whose data failed to load (SEO-03: the page answers 5xx). A neutral title, never
 * "Page not found", no canonical, and no robots rule beyond the staging override (a 5xx is not indexed anyway).
 */
export function loadErrorMetadata(): Metadata {
  const robots = pageRobots("index");
  return { title: `Temporarily unavailable | ${SITE_NAME}`, ...(robots ? { robots } : {}) };
}

/** The public origin for canonical, Open Graph, JSON-LD and sitemap URLs: PUBLIC_SITE_URL when set (a public custom
 * domain in front of a protected deployment, D-35), else primaryBaseUrl(). Auth and e-mail links are unaffected. */
export function publicSiteOrigin(): string {
  return getEnv().PUBLIC_SITE_URL ?? primaryBaseUrl();
}

/** Absolute URL of a site path (`/c/jute?page=2`) on this deployment's public origin. */
export function absoluteUrl(path: string): string {
  return new URL(path, `${publicSiteOrigin()}/`).toString();
}

/** Plain-text meta description, at most 160 characters (ADR-007 §3), cut on a word boundary. */
export function metaDescription(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= 160) return flat;
  const cut = flat.slice(0, 159);
  const space = cut.lastIndexOf(" ");
  return `${(space > 100 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

/**
 * SEO-06 / ADR-007 §3: the default Open Graph image for public pages without one of their own (app/og-image.png, the
 * wordmark on the brand colours until a brand asset exists, B-03).
 */
export const DEFAULT_OG_IMAGE = {
  path: "/og-image.png",
  width: 1200,
  height: 630,
  alt: "Tenzen.shop: B2B marketplace for verified Bangladeshi manufacturers and exporters",
} as const;

export interface PublicPageMeta {
  /** Page title without the site suffix. */
  title: string;
  description: string;
  /** Canonical path (bare path, plus `?page=N` for N > 1 on listings). */
  canonicalPath: string;
  /** ADR-007 §4: filtered / sorted listing views are `noindex, follow` with the unfiltered canonical. */
  noindexFollow?: boolean;
  /** Open Graph image: an absolute URL or a site path (made absolute here). Without one, DEFAULT_OG_IMAGE. */
  image?: { url: string; alt: string } | null;
  /** Listing page number: pages 2+ get " – Page N" in the title and "Page N: " before the description (SEO-09). */
  page?: number;
}

/**
 * SEO-M4-01: the image a page hands to social scrapers (`og:image`) and to structured data. For a UPL-09 public file
 * that is its 1200 px WebP rendition (`?w=1200`, T4-F7), not the original, which can be several MB; UPL-09 answers
 * with the original when the file has no rendition that wide. Any other URL is returned unchanged.
 */
export function shareImageUrl(url: string): string {
  return isPublicFileUrl(url) ? renditionUrl(url, 1200) : url;
}

const absoluteImageUrl = (url: string) => (url.startsWith("/") ? absoluteUrl(url) : url);

/** Title, description, canonical and Open Graph for a public page (ADR-007 §3). */
export function publicMetadata({
  title,
  description,
  canonicalPath,
  noindexFollow,
  image,
  page,
}: PublicPageMeta): Metadata {
  const fullTitle = `${pagedTitle(title, page)} | ${SITE_NAME}`;
  const desc = metaDescription(pagedDescription(description, page));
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
      images: [
        image
          ? { url: absoluteImageUrl(shareImageUrl(image.url)), alt: image.alt }
          : {
              url: absoluteUrl(DEFAULT_OG_IMAGE.path),
              width: DEFAULT_OG_IMAGE.width,
              height: DEFAULT_OG_IMAGE.height,
              alt: DEFAULT_OG_IMAGE.alt,
            },
      ],
    },
    ...(robots ? { robots } : {}),
  };
}

/**
 * A page title with its section (`X | Help Center`), dropping the section when the full title would pass about 60
 * characters with the site suffix (SEO-16), so the page's own name is not cut off in results.
 */
export function sectionTitle(title: string, section: string, max = 60): string {
  const withSection = `${title} | ${section}`;
  return `${withSection} | ${SITE_NAME}`.length > max ? title : withSection;
}

/** Campaign and click-tracking parameters: they never change what a page shows (SEO-18). */
export function isTrackingParam(key: string): boolean {
  return /^utm_/i.test(key) || ["gclid", "fbclid", "msclkid"].includes(key.toLowerCase());
}

/**
 * ADR-007 §4 for detail pages: any query parameter that changes the view (`?currency=`, a tab, …) makes it
 * `noindex, follow` with the bare canonical. Tracking parameters are ignored (SEO-18), so a shared `?utm_source=`
 * link does not send a noindex that conflicts with its canonical.
 */
export function hasViewParams(query: Record<string, string | string[] | undefined>): boolean {
  return Object.keys(query).some((k) => !isTrackingParam(k));
}

/**
 * Pages 2+ of an indexable listing are self-canonical, so each gets its own title and description (SEO-09).
 * `n` is the page number; page 1 and invalid values change nothing.
 */
export function pagedTitle(title: string, n: number | undefined): string {
  return n && n > 1 ? `${title} – Page ${n}` : title;
}

export function pagedDescription(description: string, n: number | undefined): string {
  return n && n > 1 ? `Page ${n}: ${description}` : description;
}

/** The `?page=` number of a listing URL (1 when absent or malformed), as listingCanonical reads it. */
export function listingPage(query: Record<string, string | string[] | undefined>): number {
  const raw = query.page;
  return typeof raw === "string" && /^\d{1,6}$/.test(raw) && Number(raw) > 0 ? Number(raw) : 1;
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
