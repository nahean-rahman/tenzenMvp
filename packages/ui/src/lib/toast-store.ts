/**
 * Pure toast queue logic (WF-117): max 3 visible, the rest wait in a FIFO queue; 5 s auto-dismiss
 * (driven by the provider with timers, paused on hover/focus). No React here so it is unit-testable.
 */
export type ToastTone = "success" | "error" | "info" | "warning";

export interface ToastInput {
  title: string;
  description?: string;
  tone?: ToastTone;
  /** Optional inline action, e.g. Retry or View. */
  action?: { label: string; onAction: () => void };
  /** ms before auto-dismiss. 0 keeps the toast until dismissed. Default 5000. */
  duration?: number;
}

export interface ToastItem extends Required<Pick<ToastInput, "title" | "tone" | "duration">> {
  id: string;
  description?: string | undefined;
  action?: ToastInput["action"] | undefined;
}

export interface ToastState {
  visible: ToastItem[];
  queue: ToastItem[];
}

export const MAX_VISIBLE_TOASTS = 3;
export const DEFAULT_TOAST_DURATION = 5000;
export const initialToastState: ToastState = { visible: [], queue: [] };

export type ToastAction =
  | { type: "add"; toast: ToastItem; max?: number }
  | { type: "dismiss"; id: string; max?: number }
  | { type: "clear" };

export function toastReducer(state: ToastState, action: ToastAction): ToastState {
  const max = ("max" in action && action.max) || MAX_VISIBLE_TOASTS;
  switch (action.type) {
    case "add": {
      if (state.visible.length < max)
        return { ...state, visible: [...state.visible, action.toast] };
      return { ...state, queue: [...state.queue, action.toast] };
    }
    case "dismiss": {
      const visible = state.visible.filter((t) => t.id !== action.id);
      const queue = state.queue.filter((t) => t.id !== action.id);
      // A slot freed up: promote from the queue.
      while (visible.length < max && queue.length > 0) visible.push(queue.shift() as ToastItem);
      return { visible, queue };
    }
    case "clear":
      return initialToastState;
  }
}

let counter = 0;
export function makeToast(input: ToastInput, id?: string): ToastItem {
  counter += 1;
  return {
    id: id ?? `toast-${counter}`,
    title: input.title,
    description: input.description,
    tone: input.tone ?? "info",
    action: input.action,
    duration: input.duration ?? DEFAULT_TOAST_DURATION,
  };
}
