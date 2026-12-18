"use client";
import * as D from "@radix-ui/react-dialog";
import { useReturnFocus, type FocusFallback } from "../lib/use-return-focus";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../cn";
import { IconButton } from "./button";

export interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  /** 480 or 640 wide (spec 02); full width below 768px. */
  width?: "md" | "lg";
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** Element to focus on open (e.g. a form's first field, A11Y-07); default: the first focusable (Close). */
  initialFocus?: () => HTMLElement | null;
  /**
   * Where focus goes on close when the element that opened the overlay is gone (or the action removes it shortly
   * after), e.g. the next row's action. Default: the page h1 (A11Y-1).
   */
  fallbackFocus?: FocusFallback;
}

/** WF-121 right-side drawer for detail previews and quick actions: focus trap, Esc closes, focus returns to the trigger. */
export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  width = "md",
  children,
  footer,
  className,
  initialFocus,
  fallbackFocus,
}: DrawerProps) {
  const returnFocus = useReturnFocus(open, fallbackFocus);
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="tz-overlay fixed inset-0 z-[80] bg-ink/40" />
        <D.Content
          onCloseAutoFocus={returnFocus}
          onOpenAutoFocus={(e) => {
            const el = initialFocus?.();
            if (el) {
              e.preventDefault();
              el.focus();
            }
          }}
          {...(description ? {} : { "aria-describedby": undefined })}
          className={cn(
            "tz-drawer fixed inset-y-0 right-0 z-[90] flex w-full flex-col border-l border-line bg-surface-raised shadow-raised outline-none",
            width === "md" ? "md:w-[480px]" : "md:w-[640px]",
            className,
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-4 md:px-6">
            <div className="min-w-0">
              <D.Title className="t-h3 text-ink">{title}</D.Title>
              {description ? (
                <D.Description className="t-body mt-1 text-ink-muted">{description}</D.Description>
              ) : null}
            </div>
            <D.Close asChild>
              <IconButton label="Close drawer" tooltip={false} icon={<X size={20} />} size="sm" />
            </D.Close>
          </div>
          {/* iPhone home indicator (mobile audit S2, 18 Dec 2026): the last row clears the safe area on phones. */}
          <div
            className={cn(
              "flex-1 overflow-y-auto px-4 py-4 md:px-6",
              footer ? null : "pb-[calc(1rem+env(safe-area-inset-bottom))] md:pb-4",
            )}
          >
            {children}
          </div>
          {footer ? (
            <div className="flex flex-wrap justify-end gap-2 border-t border-line px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:px-6 md:pb-4">
              {footer}
            </div>
          ) : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
