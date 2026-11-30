// PRD- path parameters: a malformed id can't name an existing product, so it is a 404 like any unknown id.
import { productIdSchema } from "@tenzen/shared";
import { notFound } from "../http/errors";

export function productParam(value: string | undefined): string {
  if (!value || !productIdSchema.safeParse(value).success) throw notFound("Product");
  return value;
}
