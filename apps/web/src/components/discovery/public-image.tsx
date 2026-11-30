import type { ImgHTMLAttributes } from "react";

/**
 * A plain `<img>` for public catalogue media: UPL-09 file URLs (ADR-004, already sized and cached by the file route)
 * and stored sample paths such as collection banners. `next/image` would need every upload host in `remotePatterns`
 * and a second resize pass, so these stay plain images, lazy unless the caller says otherwise. `alt` is required.
 */
export function PublicImage({
  alt,
  loading = "lazy",
  ...rest
}: ImgHTMLAttributes<HTMLImageElement> & { alt: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img alt={alt} loading={loading} decoding="async" {...rest} />;
}
