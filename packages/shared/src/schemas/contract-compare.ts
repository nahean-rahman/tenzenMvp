// Test support (T5-07): the structural comparer m4.test.ts introduced (T4-08), shared so the M5 schema tests use the same
// rules: property names, required properties, nullability and enum values, recursively through nested objects, arrays,
// `$ref`, `allOf` and nullable `anyOf`. Not used by shipped code.
import { readFileSync } from "node:fs";
import type { z } from "zod";
import { parseContractYaml } from "./contract-yaml";

export type Node = Record<string, unknown>;
export interface ContractSpec {
  info: Node;
  paths: Record<string, Record<string, Node>>;
  components: { schemas: Record<string, Node>; parameters: Record<string, Node> };
}

export const SPEC = parseContractYaml(
  readFileSync(new URL("../../../../docs/api/openapi.yaml", import.meta.url), "utf8"),
) as ContractSpec;
export const COMPONENTS = SPEC.components.schemas;
export const refName = (ref: string) => ref.split("/").pop()!;

export type Op = { id: string; method: string; path: string; op: Node; pathParams: Node[] };
/** Every operation of one milestone (`x-milestone`). */
export function opsOf(milestone: string): Op[] {
  return Object.entries(SPEC.paths).flatMap(([path, item]) =>
    Object.entries(item)
      .filter(([, op]) => op && typeof op === "object" && (op as Node)["x-milestone"] === milestone)
      .map(([method, op]) => ({
        id: op["x-api-id"] as string,
        method,
        path,
        op,
        pathParams: (item.parameters as Node[] | undefined) ?? [],
      })),
  );
}

/** Resolves `$ref`, merges `allOf`, drops the null branch of `anyOf` and `type: [x, "null"]`. */
export function resolve(node: Node): Node {
  if (typeof node.$ref === "string") return resolve(COMPONENTS[refName(node.$ref)]!);
  if (Array.isArray(node.allOf)) {
    const parts = (node.allOf as Node[]).map(resolve);
    return {
      type: "object",
      properties: Object.assign({}, ...parts.map((p) => p.properties ?? {})),
      required: parts.flatMap((p) => (p.required as string[] | undefined) ?? []),
      additionalProperties: parts.find((p) => p.additionalProperties !== undefined)
        ?.additionalProperties,
    };
  }
  if (Array.isArray(node.anyOf)) {
    const real = (node.anyOf as Node[]).filter((b) => b.type !== "null");
    if (real.length === 1) return resolve(real[0]!);
  }
  return node;
}
const typeOf = (n: Node) =>
  Array.isArray(n.type) ? (n.type as string[]).find((t) => t !== "null") : n.type;

type Def = {
  type: string;
  innerType?: unknown;
  element?: unknown;
  shape?: Record<string, unknown>;
  in?: unknown;
  entries?: Record<string, string>;
};
export const defOf = (s: unknown) => (s as { _zod: { def: Def } })._zod.def;
/** Peels optional / nullable / default / pipe (preprocess) wrappers. */
export function unwrap(s: unknown): unknown {
  for (;;) {
    const d = defOf(s);
    if (
      d.type === "optional" ||
      d.type === "nullable" ||
      d.type === "default" ||
      d.type === "prefault"
    )
      s = d.innerType;
    else if (d.type === "pipe")
      s = defOf(d.in).type === "transform" ? (defOf(s) as unknown as { out: unknown }).out : d.in;
    else return s;
  }
}
const accepts = (s: unknown, v: unknown) => (s as z.ZodType).safeParse(v).success;

/** Compares a zod schema with a contract node; returns human-readable mismatches. */
export function compare(schema: unknown, node: Node, path: string, out: string[] = []): string[] {
  const n = resolve(node);
  const s = unwrap(schema);
  const d = defOf(s);
  const t = typeOf(n);
  if (Array.isArray(n.enum)) {
    if (d.type !== "enum") out.push(`${path}: contract enum, zod ${d.type}`);
    else if (
      [...Object.values(d.entries!)].sort().join() !== [...(n.enum as string[])].sort().join()
    )
      out.push(
        `${path}: enum ${Object.values(d.entries!).join()} ≠ ${(n.enum as string[]).join()}`,
      );
    return out;
  }
  if (t === "array") {
    if (d.type !== "array") out.push(`${path}: contract array, zod ${d.type}`);
    else compare(d.element, n.items as Node, `${path}[]`, out);
    return out;
  }
  if (t === "object" && n.properties && Object.keys(n.properties as Node).length > 0) {
    if (d.type !== "object") return (out.push(`${path}: contract object, zod ${d.type}`), out);
    const props = n.properties as Record<string, Node>;
    const shape = d.shape!;
    const want = Object.keys(props).sort();
    const have = Object.keys(shape).sort();
    if (want.join() !== have.join())
      out.push(`${path}: keys ${have.join()} ≠ contract ${want.join()}`);
    const required = new Set((n.required as string[] | undefined) ?? []);
    for (const k of want) {
      if (!(k in shape)) continue;
      const optional = accepts(shape[k], undefined);
      if (required.has(k) === optional)
        out.push(`${path}.${k}: ${required.has(k) ? "required" : "optional"} in the contract`);
      const pk =
        typeof props[k]!.$ref === "string"
          ? COMPONENTS[refName(props[k]!.$ref as string)]!
          : props[k]!;
      const nullableInContract =
        (Array.isArray(pk.type) && (pk.type as string[]).includes("null")) ||
        (Array.isArray(pk.anyOf) && (pk.anyOf as Node[]).some((b) => b.type === "null")) ||
        pk.type === "null";
      const nullableInZod = (() => {
        let x: unknown = shape[k];
        for (;;) {
          const dd = defOf(x);
          if (dd.type === "nullable" || dd.type === "null") return true;
          if (dd.type === "optional" || dd.type === "default") x = dd.innerType;
          else return false;
        }
      })();
      if (nullableInContract !== nullableInZod)
        out.push(`${path}.${k}: nullable ${nullableInContract} in the contract`);
      compare(shape[k], props[k]!, `${path}.${k}`, out);
    }
    if (n.additionalProperties === false && accepts(s, { __extra: 1 }))
      out.push(`${path}: accepts unknown keys`);
  }
  return out;
}

/** The parameters (path + operation) of an operation, `$ref`s resolved. */
export function paramsOf(o: Op): Node[] {
  return [...o.pathParams, ...((o.op.parameters as Node[] | undefined) ?? [])].map((p) =>
    typeof p.$ref === "string" ? SPEC.components.parameters[refName(p.$ref)]! : p,
  );
}
