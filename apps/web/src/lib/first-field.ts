// A11Y-07 (M4 accessibility review, T4-43): form dialogs and drawers open on their first field, as ReasonDialog and
// OrderActionDialog do, instead of on "Close dialog". Pass as `initialFocus={() => firstField(formRef.current)}`.
const FIELD =
  'input:not([type="hidden"]):not([type="file"]):not([disabled]), textarea:not([disabled]), select:not([disabled]), [role="combobox"]:not([aria-disabled="true"]), [role="radio"]';

/** The first enabled form control inside `root` (null when there is none, so the dialog keeps its default). */
export function firstField(root: ParentNode | null | undefined): HTMLElement | null {
  return root?.querySelector<HTMLElement>(FIELD) ?? null;
}
