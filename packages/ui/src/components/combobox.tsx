"use client";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "../cn";
import { useFieldProps } from "./field";
import { controlBase, controlBorder } from "./ui-classes";

export interface ComboboxOption {
  value: string;
  label: string;
}

export interface ComboboxProps {
  options: readonly ComboboxOption[];
  value: string | null;
  onValueChange: (value: string | null) => void;
  placeholder?: string;
  id?: string;
  name?: string;
  invalid?: boolean;
  required?: boolean;
  "aria-describedby"?: string;
  emptyText?: string;
  className?: string;
}

/**
 * Simple single-select combobox (ARIA 1.2 editable combobox with list autocomplete), e.g. country or category.
 * The list opens on typing, ArrowDown / Alt+ArrowDown or a pointer click, never on focus alone (A11Y-15, WCAG 3.3.2),
 * so tabbing through a form does not pop lists open over the next fields.
 * Keys: ArrowDown/Up move, Enter selects, Esc closes (then clears), Home/End jump while open.
 */
export function Combobox({
  options,
  value,
  onValueChange,
  placeholder = "Search",
  name,
  emptyText = "No matches",
  className,
  ...rest
}: ComboboxProps) {
  const f = useFieldProps({
    id: rest.id,
    "aria-describedby": rest["aria-describedby"],
    invalid: rest.invalid,
    required: rest.required,
  });
  const uid = useId();
  const listId = `${uid}-list`;
  const selected = options.find((o) => o.value === value) ?? null;
  const [query, setQuery] = useState<string | null>(null); // null = show selected label
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const text = query ?? selected?.label ?? "";
  const filtered = useMemo(() => {
    const q = (query ?? "").trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : [...options];
  }, [options, query]);

  const choose = (o: ComboboxOption) => {
    onValueChange(o.value);
    setQuery(null);
    setOpen(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        // ArrowDown and Alt+ArrowDown open the list; the active option starts at the selected value.
        const sel = filtered.findIndex((o) => o.value === value);
        setActive(sel >= 0 ? sel : 0);
        setOpen(true);
      } else if (!e.altKey) setActive((a) => Math.min(a + 1, Math.max(filtered.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      if (!open) return;
      e.preventDefault();
      if (e.altKey) setOpen(false);
      else setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      const o = filtered[active];
      if (o) choose(o);
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
        setQuery(null);
      }
    } else if (open && e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (open && e.key === "End") {
      e.preventDefault();
      setActive(Math.max(filtered.length - 1, 0));
    }
  };

  return (
    <div className={cn("relative", className)}>
      <input
        ref={inputRef}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && filtered[active] ? `${uid}-opt-${active}` : undefined}
        id={f.id}
        aria-describedby={f["aria-describedby"]}
        aria-invalid={f["aria-invalid"]}
        required={f.required}
        autoComplete="off"
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
          if (e.target.value === "") onValueChange(null);
        }}
        onClick={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setQuery(null);
        }}
        onKeyDown={onKeyDown}
        className={cn(controlBase, controlBorder(f.invalid))}
      />
      {name ? <input type="hidden" name={name} value={value ?? ""} /> : null}
      {open ? (
        <ul
          id={listId}
          role="listbox"
          className="tz-menu absolute z-[60] mt-1 max-h-64 w-full overflow-auto rounded-lg border border-line bg-surface-raised p-1 shadow-raised"
        >
          {filtered.length === 0 ? (
            <li role="presentation" className="px-3 py-2 text-[14px] text-ink-muted">
              {emptyText}
            </li>
          ) : (
            filtered.map((o, i) => (
              <li
                key={o.value}
                id={`${uid}-opt-${i}`}
                role="option"
                aria-selected={o.value === value}
                // mousedown (not click) so the input does not blur first
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(o);
                }}
                onMouseEnter={() => setActive(i)}
                className={cn(
                  "flex min-h-10 cursor-pointer items-center rounded-md px-3 py-2 text-[14px] text-ink max-md:min-h-11",
                  i === active && "bg-slate-teal-50",
                  o.value === value && "font-semibold",
                )}
              >
                {o.label}
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
