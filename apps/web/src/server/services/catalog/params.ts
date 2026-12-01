// Path parameters of the catalog routes: a malformed PRD- / SUP- id is 422 (the contract lists 422 for these
// operations); a well-formed unknown id is 404 from the service.
import { catalogProductParamsSchema, catalogSupplierParamsSchema } from "@tenzen/shared";
import { validationFailed, zodIssues } from "../../http/errors";

export function productIdParam(params: Record<string, string>): string {
  const r = catalogProductParamsSchema.safeParse(params);
  if (!r.success) throw validationFailed(zodIssues(r.error));
  return r.data.productId;
}

export function supplierIdParam(params: Record<string, string>): string {
  const r = catalogSupplierParamsSchema.safeParse(params);
  if (!r.success) throw validationFailed(zodIssues(r.error));
  return r.data.supplierId;
}
