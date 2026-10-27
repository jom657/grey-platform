import type { PageHead } from "./page-reader";
import type { PageKind } from "./urls";
import { LOCAL_BUSINESS_TYPES } from "./constants";

export type SchemaGap = { pageUrl: string; kind: PageKind; missing: ("LocalBusiness" | "Service")[]; invalid: string[] };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** Every @type found in the page's JSON-LD (top level, arrays and @graph). */
export function schemaTypes(jsonLd: unknown[]): string[] {
  const out: string[] = [];
  const visit = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(visit);
    if (!isObj(v)) return;
    const t = v["@type"];
    if (typeof t === "string") out.push(t);
    else if (Array.isArray(t)) t.forEach((x) => typeof x === "string" && out.push(x));
    if (v["@graph"]) visit(v["@graph"]);
  };
  jsonLd.forEach(visit);
  return out;
}

export const isLocalBusinessType = (t: string) => LOCAL_BUSINESS_TYPES.includes(t) || /LocalBusiness/.test(t);

/** Which structured data this page should carry and doesn't. null = nothing to fix. */
export function auditSchema(page: { pageUrl: string; kind: PageKind; head: PageHead }): SchemaGap | null {
  if (page.kind === "other") return null;
  const types = schemaTypes(page.head.jsonLd);
  const hasLocal = types.some(isLocalBusinessType);
  const missing: SchemaGap["missing"] = [];
  if ((page.kind === "home" || page.kind === "contact") && !hasLocal) missing.push("LocalBusiness");
  if ((page.kind === "service" || page.kind === "location") && !hasLocal && !types.includes("Service")) missing.push("Service");

  const invalid = [...page.head.jsonLdErrors];
  for (const block of page.head.jsonLd) {
    if (!isObj(block)) continue;
    if (!block["@context"]) invalid.push("A JSON-LD block has no @context");
    else if (!block["@type"] && !block["@graph"]) invalid.push("A JSON-LD block has no @type");
  }
  if (missing.length === 0 && invalid.length === 0) return null;
  return { pageUrl: page.pageUrl, kind: page.kind, missing, invalid };
}
