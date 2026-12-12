"use client";
import { useRef, useState } from "react";
import {
  Button,
  Card,
  DateText,
  FormField,
  InlineAlert,
  RadioGroup,
  Stars,
  Textarea,
} from "@tenzen/ui";
import { reviewSupplier, type SupplierReview } from "./api";
import { describeOrderActionFailure } from "./labels";

// WF-026 "Rate this supplier" (ORD-14; BR-ORD-26, B-23 approved D-31; FF_SUPPLIER_REVIEWS). One review per Completed
// order: 1-5 stars and an optional comment of up to 2,000 characters. The form shows only when the API's
// `actions.review` is true (flag on, Completed, not reviewed, `buyer.reviews.write`, not impersonating); once
// reviewed the card shows the stored review read-only. The server enforces every rule again.

const RATING_OPTIONS = [
  { value: "5", label: "5 stars · Excellent" },
  { value: "4", label: "4 stars · Good" },
  { value: "3", label: "3 stars · Average" },
  { value: "2", label: "2 stars · Poor" },
  { value: "1", label: "1 star · Very poor" },
] as const;

export const REVIEW_COMMENT_MAX = 2000;

export function SupplierReviewCard({
  orderId,
  supplierName,
  review,
  canReview,
  onReviewed,
}: {
  orderId: string;
  supplierName: string;
  review: SupplierReview | null | undefined;
  canReview: boolean;
  /** Called with the stored review after a 201 (and after a 409 already_exists, to reload the order). */
  onReviewed: (review: SupplierReview | null) => void;
}) {
  const [rating, setRating] = useState<string>("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ratingError, setRatingError] = useState<string | null>(null);
  const key = useRef<{ fp: string; key: string } | null>(null);

  if (!review && !canReview) return null;

  if (review) {
    return (
      <Card
        as="section"
        aria-labelledby="order-review-h"
        className="flex flex-col gap-3"
        data-testid="order-review"
      >
        <h2 id="order-review-h" className="t-h2 text-ink">
          Your review
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <Stars value={review.rating} />
          <span className="t-small text-ink-muted">
            Reviewed on <DateText value={review.createdAt} />
          </span>
        </div>
        {review.comment ? (
          <p
            className="t-body text-ink [overflow-wrap:anywhere] whitespace-pre-line"
            data-testid="order-review-comment"
          >
            {review.comment}
          </p>
        ) : null}
        <p className="t-small text-ink-muted">
          Your rating counts towards {supplierName}&apos;s average on its public profile. Reviews
          can&apos;t be changed.
        </p>
      </Card>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!rating) {
      setRatingError("Choose a rating from 1 to 5 stars.");
      return;
    }
    setRatingError(null);
    const body = { rating: Number(rating), ...(comment.trim() ? { comment: comment.trim() } : {}) };
    const fp = JSON.stringify(body);
    if (key.current?.fp !== fp) key.current = { fp, key: crypto.randomUUID() };
    setBusy(true);
    const r = await reviewSupplier(orderId, body, key.current.key);
    setBusy(false);
    if (!r.ok) {
      if (r.status === 409) {
        onReviewed(null);
        setError(describeOrderActionFailure(r, "This order already has a review."));
        return;
      }
      setError(describeOrderActionFailure(r, "We couldn't save your review. Try again."));
      return;
    }
    key.current = null;
    onReviewed(r.data);
  };

  return (
    <Card
      as="section"
      aria-labelledby="order-review-h"
      className="flex flex-col gap-3"
      data-testid="order-review-form"
    >
      <h2 id="order-review-h" className="t-h2 text-ink">
        Rate this supplier
      </h2>
      <p className="t-body text-ink">
        How did {supplierName} do on this order? Your rating appears, without your name, in the
        supplier&apos;s average.
      </p>
      {error ? (
        <InlineAlert tone="error" title="Review not saved">
          {error}
        </InlineAlert>
      ) : null}
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <FormField label="Rating" required error={ratingError ?? undefined}>
          <RadioGroup
            name="rating"
            options={RATING_OPTIONS}
            value={rating}
            onValueChange={(v) => {
              setRating(v);
              setRatingError(null);
            }}
          />
        </FormField>
        <FormField
          label="Comment"
          optional
          hint={`What went well or could be better. Up to ${REVIEW_COMMENT_MAX.toLocaleString("en-US")} characters.`}
          error={
            comment.length > REVIEW_COMMENT_MAX
              ? `Use at most ${REVIEW_COMMENT_MAX.toLocaleString("en-US")} characters.`
              : undefined
          }
        >
          <Textarea
            name="comment"
            rows={4}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            data-testid="order-review-comment-input"
          />
        </FormField>
        <div>
          <Button
            type="submit"
            variant="primary"
            disabled={busy || comment.length > REVIEW_COMMENT_MAX}
            data-testid="order-review-submit"
          >
            {busy ? "Submitting…" : "Submit review"}
          </Button>
        </div>
      </form>
    </Card>
  );
}
