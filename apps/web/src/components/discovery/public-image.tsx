import type { ImgHTMLAttributes } from "react";
import { responsiveImage } from "@tenzen/ui";

/**
 * A plain `<img>` for public catalogue media: UPL-09 file URLs (ADR-004, cached by the file route) and stored sample
 * paths such as collection banners. `next/image` would need every upload host in `remotePatterns` and a second resize
 * pass, so these stay plain images, lazy unless the caller says otherwise. `alt` is required.
 *
 * T4-F7 (performance review M2 S4): `sizes` is the image's laid-out CSS width at 375 / 768 / 1280 px. For a UPL-09
 * URL it becomes a `srcset` over the 320 / 640 / 1200 px WebP renditions (`?w=`), so the browser never downloads the
 * full-size original for a small slot. Other sources render unchanged.
 */
export function PublicImage({
  alt,
  src,
  sizes,
  loading = "lazy",
  ...rest
}: Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "srcSet" | "sizes"> & { alt: string; src: string; sizes: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img {...responsiveImage(src, sizes)} alt={alt} loading={loading} decoding="async" {...rest} />;
}
