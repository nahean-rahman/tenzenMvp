"use client";
import { InlineAlert } from "@tenzen/ui";
import { InquiryProvider, type ActionViewer } from "@/components/inquiry";
import { SavedItemsProvider } from "@/components/discovery/save-actions";
import { RecentList } from "./recent-list";
import { SavedItemsPanel } from "./saved-items-panel";
import { SavedSearchesPanel } from "./saved-searches-panel";
import type { SavedTab } from "./saved-search-view";

function ReadOnlyNotice() {
  return (
    <div data-testid="read-only-notice">
      <InlineAlert tone="info" title="Read-only view">
        You&apos;re viewing as another user. Saving, removing and changing saved searches is turned
        off.
      </InlineAlert>
    </div>
  );
}

/** Client part of `/buyer/saved` (WF-012 / WF-013): one inquiry modal for the page, then the active tab's panel. */
export function SavedTabPanel({
  tab,
  inquiryViewer,
  quoteRequestEnabled,
  currency,
  readOnly,
  categoryNames,
  highlightId,
}: {
  tab: SavedTab;
  inquiryViewer: ActionViewer;
  quoteRequestEnabled: boolean;
  currency: string | null;
  readOnly: boolean;
  categoryNames: Record<string, string>;
  highlightId: string | null;
}) {
  return (
    <InquiryProvider viewer={inquiryViewer} quoteRequestEnabled={quoteRequestEnabled}>
      <div className="flex flex-col gap-4">
        {readOnly ? <ReadOnlyNotice /> : null}
        {tab === "searches" ? (
          <SavedSearchesPanel
            categoryNames={categoryNames}
            readOnly={readOnly}
            highlightId={highlightId}
          />
        ) : (
          <SavedItemsPanel
            key={tab}
            type={tab === "suppliers" ? "supplier" : "product"}
            currency={currency}
            readOnly={readOnly}
          />
        )}
      </div>
    </InquiryProvider>
  );
}

/** Client part of `/buyer/recent`: the save heart provider and one inquiry modal around the list. */
export function RecentPanel({
  inquiryViewer,
  quoteRequestEnabled,
  currency,
  readOnly,
}: {
  inquiryViewer: ActionViewer;
  quoteRequestEnabled: boolean;
  currency: string | null;
  readOnly: boolean;
}) {
  return (
    <SavedItemsProvider viewer={{ signedIn: true, canSave: !readOnly, readOnly }}>
      <InquiryProvider viewer={inquiryViewer} quoteRequestEnabled={quoteRequestEnabled}>
        <div className="flex flex-col gap-4">
          {readOnly ? <ReadOnlyNotice /> : null}
          <RecentList currency={currency} canSave={!readOnly} />
        </div>
      </InquiryProvider>
    </SavedItemsProvider>
  );
}
