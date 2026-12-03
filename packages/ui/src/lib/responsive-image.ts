// T4-F7 (performance review M2 S4): `srcset` / `sizes` for public catalogue images. UPL-09 serves WebP renditions
// 320 / 640 / 1200 px wide at `?w=` (falling back to the original when a width does not exist), so an `<img>` of a
// UPL-09 file lets the browser pick the smallest rendition that covers its rendered width × DPR. The original
// (`/api/v1/files/<id>` without `w`) is left for the WF-006 gallery zoom. Any other source (an authorised UPL-05 path,
// a static sample, a blob preview) is returned unchanged: only UPL-09 understands `w`.
import { IMAGE_RENDITION_WIDTHS } from "@tenzen/shared";

const PUBLIC_FILE_URL =
  /^(?:https?:\/\/[^/?#]+)?\/api\/v1\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a UPL-09 public file URL (absolute or root-relative, no query). */
export function isPublicFileUrl(src: string | null | undefined): src is string {
  return typeof src === "string" && PUBLIC_FILE_URL.test(src);
}

/** The URL of one rendition of a UPL-09 file. */
export function renditionUrl(src: string, width: (typeof IMAGE_RENDITION_WIDTHS)[number]): string {
  return `${src}?w=${width}`;
}

export interface ResponsiveImageAttrs {
  srcSet?: string;
  sizes?: string;
  src: string;
}

/**
 * `<img>` attributes for `src` rendered at `sizes` (a CSS `sizes` value matching the element's laid-out width at
 * 375 / 768 / 1280 px). For a UPL-09 URL: `srcSet` over the renditions and `src` = the widest rendition (only a
 * browser without `srcset` support uses it). Otherwise just `{ src }`.
 */
export function responsiveImage(src: string, sizes: string): ResponsiveImageAttrs {
  if (!isPublicFileUrl(src)) return { src };
  return {
    srcSet: IMAGE_RENDITION_WIDTHS.map((w) => `${renditionUrl(src, w)} ${w}w`).join(", "),
    sizes,
    src: renditionUrl(src, IMAGE_RENDITION_WIDTHS[IMAGE_RENDITION_WIDTHS.length - 1]!),
  };
}

/**
 * Rendered widths of the shared discovery images (spec 04 §2 grids; containers top out near 1280 px). Each is the
 * element's CSS width, so the browser multiplies by its DPR itself.
 */
export const IMAGE_SIZES = {
  /** Product card in the products grid (2 / 3 / 4 columns) or a 220–240 px scroll strip. */
  productCard: "(min-width: 1280px) 300px, (min-width: 768px) 33vw, 50vw",
  /** Product card, list variant: full width on phones, a 176–224 px column from the `@xl` container. */
  productListCard: "(min-width: 640px) 224px, 100vw",
  /** Supplier card cover strip (1 / 2 / 3 columns). */
  supplierCover: "(min-width: 1280px) 400px, (min-width: 640px) 50vw, 100vw",
  /** Supplier card product thumbnails (three per card). */
  supplierThumb: "(min-width: 1024px) 120px, 30vw",
  /** Category tile (2 / 3 / 4 / 6 columns). */
  categoryTile: "(min-width: 1280px) 220px, (min-width: 640px) 33vw, 50vw",
  /** PDP gallery main image (WF-006): full width on phones, half the page from 768 px. */
  gallery: "(min-width: 1280px) 620px, (min-width: 768px) 50vw, 100vw",
  /** PDP gallery thumbnails (64 px). */
  galleryThumb: "64px",
} as const;
