import { LoadingRegion, Skeleton, SkeletonText } from "@tenzen/ui";

/** WF-128 skeleton for the product detail page while CATL-03 loads (gallery, buy box, tabs, rail). */
export default function ProductLoading() {
  return (
    <div
      className="mx-auto w-full max-w-[1280px] px-4 py-6 md:px-8 md:py-8"
      data-testid="pdp-loading"
    >
      <LoadingRegion label="Loading product">
        <div className="flex flex-col gap-8">
          <Skeleton className="h-4 w-64 max-w-full" />
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-8">
            <Skeleton className="aspect-square w-full" />
            <div className="flex flex-col gap-4">
              <Skeleton className="h-6 w-40" />
              <Skeleton className="h-9 w-4/5" />
              <Skeleton className="h-8 w-48" />
              <Skeleton className="h-32 w-full" />
              <SkeletonText lines={4} />
              <Skeleton className="h-12 w-full" />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div className="flex flex-col gap-4">
              <Skeleton className="h-10 w-full" />
              <SkeletonText lines={6} />
            </div>
            <Skeleton className="h-72 w-full" />
          </div>
        </div>
      </LoadingRegion>
    </div>
  );
}
