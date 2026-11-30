"use client";
import { Button } from "@tenzen/ui";
import { SubmitButton } from "@/components/auth/submit-button";

/**
 * Spec 04 §13 "Unsaved changes bar at the bottom: You have unsaved changes · Discard · Save changes". Sticks to the
 * bottom of the viewport while the form is dirty; when clean it shows only the Save button (disabled reason in the
 * hint), so the action keeps its place. Lives inside the <form>: Save submits it.
 */
export function UnsavedBar({
  dirty,
  busy,
  onDiscard,
  saveLabel = "Save Changes",
  testId,
}: {
  dirty: boolean;
  busy: boolean;
  onDiscard: () => void;
  saveLabel?: string;
  testId: string;
}) {
  return (
    <div
      className={
        dirty
          ? "sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-raised px-4 py-3 shadow-raised @2xl:mx-0 @2xl:rounded-lg @2xl:border"
          : "flex flex-wrap items-center justify-end gap-3"
      }
      data-testid={`${testId}-bar`}
      data-dirty={dirty ? "true" : "false"}
    >
      {dirty ? (
        <p className="t-body-strong text-ink" role="status">
          You have unsaved changes
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {dirty ? (
          <Button
            type="button"
            variant="ghost"
            onClick={onDiscard}
            disabled={busy}
            data-testid={`${testId}-discard`}
          >
            Discard
          </Button>
        ) : null}
        <SubmitButton variant="primary" loading={busy} data-testid={`${testId}-save`}>
          {saveLabel}
        </SubmitButton>
      </div>
    </div>
  );
}
