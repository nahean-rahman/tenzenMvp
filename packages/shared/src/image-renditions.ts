// A plain module (no Zod): `@tenzen/ui` responsive images read the widths on every public page, so they must not pull
// in schemas/m0.ts and Zod with them (perf M4 P1). schemas/m0.ts re-exports both for the UPL-09 query schema.

/** WebP rendition widths UPL-02 creates for public images and UPL-09 `?w=` serves (T4-F7, perf review M2 S4). */
export const IMAGE_RENDITION_WIDTHS = [320, 640, 1200] as const;
export type ImageRenditionWidth = (typeof IMAGE_RENDITION_WIDTHS)[number];
