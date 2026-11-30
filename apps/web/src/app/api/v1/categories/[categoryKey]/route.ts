// CAT-02: one visible category by id or slug, with breadcrumb, attribute definitions and children (WF-040/041/002).
import { route } from "@/server/http/route";
import { notFound } from "@/server/http/errors";
import { categoryDetail } from "@/server/services/catalog-config";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ params }) => {
    const key = params.categoryKey ?? "";
    if (key.length < 1 || key.length > 120) throw notFound("Category");
    const detail = await categoryDetail(key);
    if (!detail) throw notFound("Category");
    return { body: detail, headers: { "Cache-Control": "public, max-age=60, s-maxage=300" } };
  },
  { auth: "public", rateLimit: "public-read" },
);
