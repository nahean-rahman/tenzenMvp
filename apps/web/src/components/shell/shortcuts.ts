"use client";
import { useSyncExternalStore } from "react";

/**
 * Keyboard shortcuts for search (A11Y-05, WCAG 2.1.4 Character Key Shortcuts).
 * - Ctrl+K / Cmd+K always opens search (a modifier shortcut, allowed by 2.1.4).
 * - "/" is a single-character shortcut, so the user can turn it off. The choice is stored in this browser only
 *   (localStorage `tenzen.shortcuts.slash`, default on) and is offered in the search overlay and the account menu.
 *   It never fires while focus is in a text field.
 */
export const SLASH_PREF_KEY = "tenzen.shortcuts.slash";
const SLASH_EVENT = "tz:shortcuts";

export function readSlashPref(): boolean {
  try {
    return window.localStorage.getItem(SLASH_PREF_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setSlashPref(on: boolean): void {
  try {
    window.localStorage.setItem(SLASH_PREF_KEY, on ? "1" : "0");
  } catch {
    /* storage unavailable: the choice lasts for this page view only */
  }
  window.dispatchEvent(new Event(SLASH_EVENT));
}

function subscribe(cb: () => void): () => void {
  window.addEventListener("storage", cb);
  window.addEventListener(SLASH_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(SLASH_EVENT, cb);
  };
}

/** Live value of the "/" preference (server render: on). */
export function useSlashPref(): boolean {
  return useSyncExternalStore(subscribe, readSlashPref, () => true);
}

/** True when a keystroke belongs to a text field (so "/" types a slash there instead of opening search). */
export function isTyping(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable === true
  );
}

export type SearchShortcut = "modifier" | "slash" | null;

/** Which search shortcut a keydown is, honouring the "/" preference and text fields. Pure apart from storage. */
export function searchShortcut(
  e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "target">,
  slashEnabled: boolean,
): SearchShortcut {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
    return "modifier";
  }
  if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return null;
  if (!slashEnabled || isTyping(e.target)) return null;
  return "slash";
}
