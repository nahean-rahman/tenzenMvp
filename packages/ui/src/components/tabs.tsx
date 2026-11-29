"use client";
import * as T from "@radix-ui/react-tabs";
import type { ReactNode } from "react";
import { cn } from "../cn";
import { focusRing } from "./ui-classes";

export interface TabItem {
  value: string;
  label: ReactNode;
  content: ReactNode;
  disabled?: boolean;
}

export interface TabsProps {
  items: readonly TabItem[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Accessible name of the tab list. */
  label: string;
  className?: string;
}

/** Underline tabs (orange active underline). Arrow keys move, Home/End jump; panels are tabbable regions. */
export function Tabs({ items, label, className, ...rest }: TabsProps) {
  const first = items[0]?.value;
  return (
    <T.Root
      {...(rest.value === undefined
        ? { defaultValue: rest.defaultValue ?? first }
        : { value: rest.value })}
      {...(rest.onValueChange ? { onValueChange: rest.onValueChange } : {})}
      className={className}
    >
      <T.List aria-label={label} className="flex gap-6 overflow-x-auto border-b border-line">
        {items.map((it) => (
          <T.Trigger
            key={it.value}
            value={it.value}
            {...(it.disabled ? { disabled: true } : {})}
            className={cn(
              "t-body-strong -mb-px min-h-10 border-b-2 border-transparent px-1 whitespace-nowrap text-ink-muted max-md:min-h-11",
              "transition-colors duration-(--duration-base) hover:text-ink disabled:cursor-not-allowed disabled:opacity-50",
              "data-[state=active]:border-brand-orange data-[state=active]:text-ink",
              focusRing,
            )}
          >
            {it.label}
          </T.Trigger>
        ))}
      </T.List>
      {items.map((it) => (
        <T.Content key={it.value} value={it.value} className={cn("pt-4", focusRing)}>
          {it.content}
        </T.Content>
      ))}
    </T.Root>
  );
}
