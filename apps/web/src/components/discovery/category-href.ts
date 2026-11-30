// The canonical category path (ADR-007 §4). Its own dependency-free module so server code such as the sitemap can use
// it without pulling in the UI package types that catalog-view.ts imports.

export function categoryHref(path: readonly { slug: string }[]): string {
  const root = path[0];
  const leaf = path[path.length - 1];
  if (!root || !leaf) return "/";
  return root === leaf ? `/c/${root.slug}` : `/c/${root.slug}/${leaf.slug}`;
}
