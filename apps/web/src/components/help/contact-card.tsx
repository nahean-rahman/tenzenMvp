import { LifeBuoy, Plus } from "lucide-react";
import Link from "next/link";
import { Button, Card, DateText, RecordId, StatusBadge } from "@tenzen/ui";
import { TICKET_CATEGORY_LABELS } from "@/components/buyer/ticket-labels";
import type { SessionContext } from "@/server/session";
import { loadRecentTickets } from "./help-data";

const linkClass =
  "rounded-sm text-ink underline underline-offset-2 hover:text-brand-orange-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

/**
 * WF-030 right rail: "Contact Support" and "My Tickets". Tickets are created at `/buyer/support/new` (RTKT-02, buyer
 * sign-in needed); guests are sent to sign in first. The official contact details are D-18 / B-03 placeholders
 * (BR-DISC-07 rejected): no phone, email or address is shown until confirmed. The contact form for guests stays off
 * (B-35, CTO decision D4).
 */
export async function ContactCard({ ctx }: { ctx: SessionContext | null }) {
  const buyer = ctx?.memberships.some((m) => m.companyKind === "buyer") ?? false;
  const tickets = buyer && ctx ? await loadRecentTickets(ctx) : null;
  return (
    <div className="flex flex-col gap-6">
      <section
        id="contact"
        aria-labelledby="help-contact-title"
        className="scroll-mt-24"
        data-testid="help-contact"
      >
        <Card tone="cool" className="flex flex-col gap-3">
          <h2 id="help-contact-title" className="t-h3 flex items-center gap-2 text-ink">
            <LifeBuoy aria-hidden="true" size={20} />
            Contact Support
          </h2>
          {buyer ? (
            <>
              <p className="t-body text-ink">
                Can&apos;t find the answer? Send our support team a ticket. We reply on the ticket
                and notify you.
              </p>
              <Button asChild variant="primary">
                <Link href="/buyer/support/new" data-testid="help-create-ticket">
                  <Plus aria-hidden="true" size={16} />
                  Submit a Ticket
                </Link>
              </Button>
            </>
          ) : ctx ? (
            <p className="t-body text-ink">
              Support tickets are opened from a buyer account. Use the details below to reach us in
              the meantime.
            </p>
          ) : (
            <>
              <p className="t-body text-ink">
                Can&apos;t find the answer? Sign in to send our support team a ticket and follow the
                replies.
              </p>
              <Button asChild variant="primary">
                <Link href="/auth/sign-in?next=%2Fbuyer%2Fsupport%2Fnew" data-testid="help-sign-in">
                  Sign In to Contact Support
                </Link>
              </Button>
            </>
          )}
          <p className="t-body text-ink" data-testid="help-contact-details">
            Contact details pending confirmation
          </p>
          <p className="t-small text-ink-muted">
            Tenzen&apos;s official support email, phone and address will appear here once they are
            confirmed.
          </p>
          <p id="report" className="t-small scroll-mt-24 text-ink-muted">
            To report a problem with a listing, an order or a supplier, submit a ticket and choose
            the matching topic.
          </p>
        </Card>
      </section>

      {buyer ? (
        <Card
          as="section"
          aria-labelledby="help-tickets-title"
          className="flex flex-col gap-3"
          data-testid="help-my-tickets"
        >
          <h2 id="help-tickets-title" className="t-h3 text-ink">
            My Tickets
          </h2>
          {tickets && !tickets.ok ? (
            <p className="t-body text-ink-muted">
              We couldn&apos;t load your tickets right now (reference {tickets.ref}).{" "}
              <Link href="/buyer/support" className={linkClass}>
                Open My Tickets
              </Link>
            </p>
          ) : tickets && tickets.data.items.length === 0 ? (
            <p className="t-body text-ink-muted">You haven&apos;t raised any tickets.</p>
          ) : tickets ? (
            <ul className="flex flex-col divide-y divide-line">
              {tickets.data.items.map((t) => (
                <li key={t.id} className="flex flex-col gap-1 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <RecordId id={t.id} />
                    <StatusBadge domain="ticket" status={t.status} />
                  </div>
                  <Link
                    href={`/buyer/support/${t.id}`}
                    className={`t-body-strong break-words ${linkClass}`}
                  >
                    {t.subject}
                  </Link>
                  <span className="t-small text-ink-muted">
                    {TICKET_CATEGORY_LABELS[t.category] ?? t.category} ·{" "}
                    <DateText value={t.updatedAt} />
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <Link
            href="/buyer/support"
            className={`t-body inline-flex min-h-11 items-center md:min-h-8 ${linkClass}`}
          >
            View all tickets
          </Link>
        </Card>
      ) : null}
    </div>
  );
}
