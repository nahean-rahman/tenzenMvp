"use client";
import * as S from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "../cn";
import { useFieldProps } from "./field";
import { controlBase, controlBorder } from "./ui-classes";

export interface SelectOption {
  /** Must be non-empty (Radix reserves "" for clearing). */
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  options: readonly SelectOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  name?: string;
  id?: string;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  "aria-label"?: string;
  "aria-describedby"?: string;
  className?: string;
}

/** Single select (Radix). Keyboard: Space/Enter/Arrows open, type-ahead, Esc closes, form-submittable via `name`. */
export function Select({
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder = "Select an option",
  name,
  disabled,
  required,
  invalid,
  className,
  ...aria
}: SelectProps) {
  const f = useFieldProps({
    id: aria.id,
    "aria-describedby": aria["aria-describedby"],
    invalid,
    required,
  });
  return (
    <S.Root
      {...(value !== undefined ? { value } : {})}
      {...(defaultValue !== undefined ? { defaultValue } : {})}
      {...(onValueChange ? { onValueChange } : {})}
      {...(name ? { name } : {})}
      {...(disabled ? { disabled } : {})}
      {...(f.required ? { required: true } : {})}
    >
      <S.Trigger
        id={f.id}
        aria-label={aria["aria-label"]}
        aria-describedby={f["aria-describedby"]}
        aria-invalid={f["aria-invalid"]}
        className={cn(
          controlBase,
          controlBorder(f.invalid),
          "flex items-center justify-between gap-2 text-left data-[placeholder]:text-ink-muted",
          className,
        )}
      >
        <S.Value placeholder={placeholder} />
        <S.Icon>
          <ChevronDown aria-hidden="true" size={16} className="text-ink-muted" />
        </S.Icon>
      </S.Trigger>
      <S.Portal>
        {/* Layer scale: page popovers sit above the Dialog/Drawer overlay (80) and panel (90), below toasts (100), so a
            Select inside a Dialog opens on top of it and stays clickable. */}
        <S.Content
          position="popper"
          sideOffset={4}
          className="tz-menu z-[95] max-h-72 min-w-(--radix-select-trigger-width) overflow-hidden rounded-lg border border-line bg-surface-raised shadow-raised"
        >
          <S.Viewport className="p-1">
            {options.map((o) => (
              <S.Item
                key={o.value}
                value={o.value}
                {...(o.disabled ? { disabled: true } : {})}
                className="relative flex min-h-10 cursor-default items-center rounded-md py-2 pl-8 pr-3 text-[14px] text-ink outline-none select-none data-[disabled]:text-ink-muted data-[highlighted]:bg-slate-teal-50 max-md:min-h-11"
              >
                <S.ItemIndicator className="absolute left-2 inline-flex">
                  <Check aria-hidden="true" size={16} />
                </S.ItemIndicator>
                <S.ItemText>{o.label}</S.ItemText>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}
