"use client";
// The 06 §14 settings sections served by SET-01/02 (security, marketplace + fees, orders): a page header and one card per
// section the caller holds the key for. Fixed values read-only with their source; editable values per the server.
import { InlineAlert } from "@tenzen/ui";
import { PageHeader } from "@/components/admin/common/ui";
import type { SettingsSection } from "./api";
import { SettingsSectionCard } from "./section-form";

export interface SectionCardSpec {
  section: SettingsSection;
  title: string;
  description?: string;
}

export function SettingsSectionPage({
  title,
  subtitle,
  cards,
  next,
  note,
}: {
  title: string;
  subtitle: string;
  cards: readonly SectionCardSpec[];
  next: string;
  note?: { title: string; body: string } | null;
}) {
  return (
    <div className="flex flex-col gap-6" data-testid="settings-section-page">
      <PageHeader title={title} subtitle={subtitle} />
      {note ? (
        <div data-testid="settings-note">
          <InlineAlert tone="info" title={note.title}>
            {note.body}
          </InlineAlert>
        </div>
      ) : null}
      {cards.map((c) => (
        <SettingsSectionCard
          key={c.section}
          section={c.section}
          title={c.title}
          {...(c.description ? { description: c.description } : {})}
          next={next}
        />
      ))}
    </div>
  );
}
