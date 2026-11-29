"use client";
import * as T from "@radix-ui/react-tooltip";
import type { ReactNode } from "react";

export interface TooltipProps {
  content: ReactNode;
  children: ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  delayMs?: number;
}

/** Hover and keyboard-focus tooltip. The trigger must be focusable (icon-only buttons always get one, spec 02 §7). */
export function Tooltip({ content, children, side = "top", delayMs = 200 }: TooltipProps) {
  return (
    <T.Provider delayDuration={delayMs}>
      <T.Root>
        <T.Trigger asChild>{children}</T.Trigger>
        <T.Portal>
          <T.Content
            side={side}
            sideOffset={6}
            className="tz-tooltip z-[70] max-w-[280px] rounded-md bg-night px-3 py-2 t-small text-on-night shadow-raised"
          >
            {content}
            <T.Arrow className="fill-night" />
          </T.Content>
        </T.Portal>
      </T.Root>
    </T.Provider>
  );
}
