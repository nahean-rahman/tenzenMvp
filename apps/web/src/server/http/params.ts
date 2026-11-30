import { notFound } from "./errors";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A malformed id can't name an existing record: answer 404 like any other unknown id. */
export function uuidParam(value: string | undefined, what: string): string {
  if (!value || !UUID.test(value)) throw notFound(what);
  return value.toLowerCase();
}

const SUPPLIER_ID = /^SUP-\d{4,10}$/;

/** A supplier public id (SUP-1001) in a path; anything else is 404 like an unknown supplier. */
export function supplierParam(value: string | undefined): string {
  if (!value || !SUPPLIER_ID.test(value)) throw notFound("Supplier");
  return value;
}
