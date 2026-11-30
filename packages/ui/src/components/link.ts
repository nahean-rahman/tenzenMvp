import type { AnchorHTMLAttributes, ComponentType } from "react";

/**
 * Link renderer accepted by the public discovery components (`next/link` fits; the default is a plain `<a>`).
 * Components never navigate themselves: they render hrefs and call callbacks.
 */
export type LinkComponent = ComponentType<
  Pick<
    AnchorHTMLAttributes<HTMLAnchorElement>,
    | "className"
    | "children"
    | "aria-label"
    | "aria-current"
    | "aria-describedby"
    | "rel"
    | "onClick"
    | "tabIndex"
    | "title"
  > & { href: string }
>;

export const DefaultLink = "a" as unknown as LinkComponent;
