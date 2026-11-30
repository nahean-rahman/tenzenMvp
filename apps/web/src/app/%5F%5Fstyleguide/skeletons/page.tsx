import {
  Button,
  Card,
  CardHeader,
  LoadingRegion,
  Skeleton,
  SkeletonAvatar,
  SkeletonCard,
  SkeletonDetailPage,
  SkeletonProductCard,
  SkeletonTable,
  SkeletonText,
  SkeletonThread,
  Spinner,
} from "@tenzen/ui";
import { assertStyleguideEnabled } from "../guard";
import { DemoSection, PageTitle } from "../section";

export default function SkeletonsPage() {
  assertStyleguideEnabled();
  return (
    <>
      <PageTitle
        wf="WF-128"
        title="Skeletons and Loading"
        subtitle="No loader under 100 ms; inline spinner up to 1 s; skeletons for page and section loads beyond that."
      />

      <DemoSection id="wf-128-table" title="Table skeleton">
        <LoadingRegion label="Loading orders">
          <SkeletonTable rows={5} columns={5} />
        </LoadingRegion>
      </DemoSection>

      <DemoSection id="wf-128-product" title="Product card skeleton">
        <LoadingRegion
          label="Loading products"
          className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4"
        >
          <SkeletonProductCard />
          <SkeletonProductCard />
          <SkeletonProductCard className="max-lg:hidden" />
          <SkeletonProductCard className="max-lg:hidden" />
        </LoadingRegion>
      </DemoSection>

      <DemoSection id="wf-128-thread" title="Message thread skeleton">
        <LoadingRegion label="Loading messages">
          <SkeletonThread messages={3} />
        </LoadingRegion>
      </DemoSection>

      <DemoSection id="wf-128-primitives" title="Text, avatar and card primitives">
        <LoadingRegion label="Loading profile" className="grid gap-6 md:grid-cols-2">
          <div className="flex items-center gap-3">
            <SkeletonAvatar size={48} />
            <SkeletonText lines={2} className="flex-1" />
          </div>
          <SkeletonCard />
          <Skeleton className="h-10 w-40" />
        </LoadingRegion>
      </DemoSection>

      <DemoSection id="wf-128-detail" title="Detail page skeleton">
        <LoadingRegion label="Loading order details">
          <SkeletonDetailPage />
        </LoadingRegion>
      </DemoSection>

      <DemoSection id="wf-128-spinners" title="Spinners and progress">
        <Card>
          <CardHeader
            title="Inline (100 ms to 1 s)"
            subtitle="A spinner in the button or field, never a full-page loader"
          />
          <div className="flex flex-wrap items-center gap-4">
            <Button variant="primary" loading>
              Submitting…
            </Button>
            <span className="t-body inline-flex items-center gap-2 text-ink-muted">
              <Spinner /> Checking availability
            </span>
          </div>
        </Card>
      </DemoSection>
    </>
  );
}
