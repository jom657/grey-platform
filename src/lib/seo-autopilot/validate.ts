// MagnetOS checks every draft before it reaches the queue. The agent writes;
// these rules decide what's allowed (lengths, house copy rules, and schema that
// only states facts we actually have).
import { BANNED_WORDS } from "@/lib/blog/constants";
import { usEnglishHits } from "@/lib/blog/us-english";
import { sanitizeBlogHtml } from "@/lib/blog/validate";
import { DEPRECATED_SCHEMA_TYPES, META_MAX, META_MIN, TITLE_MAX } from "./constants";
import { isLocalBusinessType } from "./schema-audit";
import { hasScheme, siteHost } from "./urls";

export type TitleMetaDraft = {
  title: string;
  metaDescription: string;
  altTitle: string;
  altMetaDescription: string;
  why: string;
};
export type SchemaDraft = { jsonLd: Record<string, unknown>; notes: string; missingFacts: string[] };
export type RefreshDraft = {
  diagnosis: string;
  changes: string[];
  sections: { heading: string; html: string }[];
  dateAdvice: "update-published" | "update-modified" | "keep";
  rewriteInstead: boolean;
  changesMade: { section: string; change: string }[];
};
export type Facts = {
  businessName: string;
  phone: string | null;
  address: string | null;
  website: string | null;
  hours: string | null;
};

/** House copy rules shared by every draft: no dashes, no buzzwords, US spelling. */
export function textRuleErrors(label: string, text: string): string[] {
  const errors: string[] = [];
  if (/[–—]/.test(text)) errors.push(`${label} has an em or en dash`);
  for (const w of BANNED_WORDS) {
    if (new RegExp(`\\b${w.replace(/[-\s]/g, "[-\\s]")}\\w*\\b`, "i").test(text)) errors.push(`${label} uses the banned word "${w}"`);
  }
  for (const [uk, us] of usEnglishHits(text)) errors.push(`${label}: use "${us}" not "${uk}"`);
  return errors;
}

const queryWords = (q: string) =>
  q
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

function pairErrors(prefix: string, title: string, meta: string, query: string | null): string[] {
  const errors: string[] = [];
  const t = title.trim();
  const m = meta.trim();
  if (!t) errors.push(`${prefix}title is empty`);
  if (t.length > TITLE_MAX) errors.push(`${prefix}${prefix ? "t" : "T"}itle is ${t.length} characters (max ${TITLE_MAX})`);
  if (m.length < META_MIN || m.length > META_MAX)
    errors.push(`${prefix}${prefix ? "m" : "M"}eta description is ${m.length} characters (${META_MIN}–${META_MAX})`);
  if (query) {
    const hay = `${t} ${m}`.toLowerCase();
    const missing = queryWords(query).filter((w) => !hay.includes(w) && !hay.includes(w.replace(/s$/, "")));
    if (missing.length) errors.push(`${prefix}${prefix ? "d" : "D"}oesn't use the search term "${query}" (missing: ${missing.join(", ")})`);
  }
  errors.push(...textRuleErrors(`${prefix}${prefix ? "t" : "T"}itle`, t), ...textRuleErrors(`${prefix}${prefix ? "m" : "M"}eta description`, m));
  return errors;
}

export function validateTitleMeta(d: TitleMetaDraft, ctx: { query: string | null }): string[] {
  return [
    ...pairErrors("", d.title ?? "", d.metaDescription ?? "", ctx.query),
    ...pairErrors("Alternative ", d.altTitle ?? "", d.altMetaDescription ?? "", ctx.query),
  ];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const typesOf = (o: Obj): string[] => {
  const t = o["@type"];
  return typeof t === "string" ? [t] : Array.isArray(t) ? t.filter((x): x is string => typeof x === "string") : [];
};
const digits = (s: string) => s.replace(/\D/g, "").slice(-10);
const alnum = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** The host of an absolute URL only (a relative or scheme-less value has none). */
const hostOf = (u: string) => (hasScheme(u) ? siteHost(u) : "");
const REVIEW_TYPES = ["AggregateRating", "Review", "EmployerAggregateRating"];

/** Address parts the agent wrote must be in the client's address on file. */
function addressErrors(val: unknown, facts: Facts): string[] {
  if (!facts.address) return ["address isn't on file for this client; leave it out"];
  const onFile = alnum(facts.address);
  const fileDigits = facts.address.replace(/\D/g, "");
  const parts: Obj = typeof val === "string" ? { streetAddress: val } : isObj(val) ? val : {};
  const errors: string[] = [];
  const street = typeof parts.streetAddress === "string" ? parts.streetAddress : "";
  if (street && !onFile.includes(alnum(street))) errors.push(`streetAddress "${street}" doesn't match the client's address`);
  const zip = typeof parts.postalCode === "string" || typeof parts.postalCode === "number" ? String(parts.postalCode) : "";
  if (zip && !fileDigits.includes(zip.replace(/\D/g, ""))) errors.push(`postalCode "${zip}" doesn't match the client's address`);
  return errors;
}
const PLACEHOLDER = /\[[^\]]{1,40}\]|\bTODO\b|example\.com|lorem ipsum/i;
const URL_KEYS = ["url", "logo", "image", "sameAs", "hasMap"];

export function validateSchemaDraft(d: SchemaDraft, facts: Facts): string[] {
  const errors: string[] = [];
  const root = d.jsonLd;
  if (!isObj(root)) return ["JSON-LD must be an object"];
  if (root["@context"] !== "https://schema.org" && root["@context"] !== "http://schema.org")
    errors.push('JSON-LD needs "@context": "https://schema.org"');
  const topNodes = Array.isArray(root["@graph"]) ? (root["@graph"] as unknown[]).filter(isObj) : [root];
  if (topNodes.every((n) => typesOf(n).length === 0)) errors.push("JSON-LD needs an @type");
  for (const n of topNodes) if (typesOf(n).includes("FAQPage")) errors.push("FAQPage isn't suggested (Google retired FAQ rich results)");

  const visit = (v: unknown, path: string) => {
    if (Array.isArray(v)) return v.forEach((x, i) => visit(x, `${path}[${i}]`));
    if (typeof v === "string") {
      if (PLACEHOLDER.test(v)) errors.push(`${path} looks like placeholder text`);
      return;
    }
    if (!isObj(v)) return;
    const types = typesOf(v);
    for (const t of types) {
      if (DEPRECATED_SCHEMA_TYPES.includes(t)) errors.push(`${t} is a retired schema type`);
      if (REVIEW_TYPES.includes(t)) errors.push(`${t} markup isn't allowed (we never mark up ratings or reviews)`);
    }
    // Every business node that names itself must use the client's exact name (nested providers too).
    if (types.some(isLocalBusinessType) && typeof v.name === "string" && v.name.trim().toLowerCase() !== facts.businessName.trim().toLowerCase())
      errors.push(`name "${v.name.trim()}" must be the business name "${facts.businessName}"`);
    for (const [k, val] of Object.entries(v)) {
      if (k === "aggregateRating") errors.push("aggregateRating isn't allowed (we never mark up ratings)");
      if (k === "review" || k === "reviews") errors.push("review isn't allowed (we never mark up reviews)");
      if (k === "address") errors.push(...addressErrors(val, facts));
      if (k === "url" && typeof val === "string" && facts.website && hostOf(val) && hostOf(val) !== siteHost(facts.website))
        errors.push(`url ${val} isn't on the client's site (${facts.website})`);
      if ((k === "openingHours" || k === "openingHoursSpecification") && !facts.hours)
        errors.push("Opening hours aren't stated for this client; leave them out");
      if (k === "telephone" && typeof val === "string") {
        if (!facts.phone) errors.push("telephone isn't on file for this client; leave it out");
        else if (digits(val) !== digits(facts.phone)) errors.push(`telephone ${val} doesn't match the client's phone ${facts.phone}`);
      }
      if (URL_KEYS.includes(k)) {
        for (const u of Array.isArray(val) ? val : [val])
          if (typeof u === "string" && !/^https?:\/\//.test(u)) errors.push(`${k} must be an absolute URL (got "${u}")`);
      }
      visit(val, path ? `${path}.${k}` : k);
    }
  };
  visit(root, "");

  for (const n of topNodes) {
    if (typesOf(n).some(isLocalBusinessType) && !(typeof n.name === "string" && n.name.trim())) errors.push("The business entry needs a name");
  }
  return [...new Set(errors)];
}

export function validateRefreshDraft(d: RefreshDraft): string[] {
  const errors: string[] = [];
  if (!d.diagnosis?.trim()) errors.push("Add a short diagnosis");
  if (!d.changes?.length) errors.push("List at least one change");
  if (!d.rewriteInstead && !d.sections?.length) errors.push("Add at least one rewritten section (or set rewriteInstead)");
  if (!["update-published", "update-modified", "keep"].includes(d.dateAdvice)) errors.push("dateAdvice is invalid");
  const text = [
    d.diagnosis,
    ...(d.changes ?? []),
    ...(d.sections ?? []).flatMap((s) => [s.heading, sanitizeBlogHtml(s.html).replace(/<[^>]+>/g, " ")]),
  ].join("\n");
  errors.push(...textRuleErrors("Refresh", text));
  return errors;
}
