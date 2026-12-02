"use client";
// A11Y-03 / A11Y-10 (M3 accessibility review): when a record page or the split view's reading pane shows a record,
// the tab title names it ("INQ-3303 · Organic cotton totes · Inquiry | Tenzen.shop") and, if the navigation left
// focus on <body> (a row that re-rendered, a list → detail switch at 375 px) or on the control that opened it, focus
// moves to the record's heading.
import { useEffect, type RefObject } from "react";
import { focusAfter } from "./focus-after";

const SITE = "Tenzen.shop";

/**
 * `title` null while loading; set it once the record is shown. `from`: a container (e.g. the split view's inbox)
 * whose focused control also hands focus to the heading, since choosing a row there is what opened this record.
 */
export function useRecordArrival(
  heading: RefObject<HTMLElement | null>,
  title: string | null,
  from?: string,
): void {
  useEffect(() => {
    if (!title) return;
    document.title = `${title} | ${SITE}`;
    const active = document.activeElement;
    if (from && active instanceof HTMLElement && active.closest(from)) heading.current?.focus();
    else focusAfter(() => heading.current, 10);
  }, [title, heading, from]);
}
