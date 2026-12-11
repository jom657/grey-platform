// Strict matching: does an AI answer link the client's website or name the business in full?
// A common word of the name is never enough (the old substring match scored a test client 100%).
import type { AiCell, EngineAnswer } from "./types";

const LEGAL = new Set(["llc", "inc", "co", "corp", "corporation", "ltd", "pllc", "pc", "lp", "llp"]);
/** Words that can't stand alone as a brand: trades, praise and place words. The question's words are added per answer. */
const GENERIC = new Set([
  "best", "pro", "pros", "elite", "premier", "precision", "quality", "superior", "reliable", "local", "affordable",
  "express", "expert", "experts", "master", "masters", "first", "choice", "united", "american", "national", "city",
  "roofing", "roofer", "roofers", "plumbing", "plumber", "plumbers", "hvac", "heating", "cooling", "electric",
  "electrical", "electrician", "dental", "dentist", "law", "legal", "lawyer", "landscaping", "cleaning", "painting",
  "construction", "remodeling", "services", "service", "solutions", "group", "company", "home", "homes", "auto",
]);
const MIN_ONE_WORD = 5;
const MAX_LIST = 10;
const SNIPPET_MAX = 240;

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter(Boolean);

/** "The Smith & Sons Co." → "smith and sons". */
export function normalizeName(name: string): string {
  const w = words(name);
  while (w.length && LEGAL.has(w[w.length - 1])) w.pop();
  if (w[0] === "the" && w.length > 1) w.shift();
  return w.join(" ");
}

const cleanHost = (h: string) => h.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");

/** The website's host without www, or null. */
export function siteDomain(website: string | null): string | null {
  const t = (website ?? "").trim();
  if (!t) return null;
  try {
    const host = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).hostname;
    return host.includes(".") ? cleanHost(host) : null;
  } catch {
    return null;
  }
}

function hostOf(urlOrDomain: string): string {
  try {
    return cleanHost(new URL(/^https?:\/\//i.test(urlOrDomain) ? urlOrDomain : `https://${urlOrDomain}`).hostname);
  } catch {
    return cleanHost(urlOrDomain);
  }
}

const onDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

function strongEnough(name: string, questionWords: Set<string>): boolean {
  if (!name) return false;
  if (name.includes(" ")) return true;
  return name.length >= MIN_ONE_WORD && !GENERIC.has(name) && !questionWords.has(name);
}

/** The business name and Business Profile titles, normalised and deduped; weak one-word names left out. */
export function brandNames(businessName: string, gbpTitles: (string | null)[], question = ""): string[] {
  const qw = new Set(words(question));
  const out: string[] = [];
  for (const raw of [businessName, ...gbpTitles]) {
    const n = raw ? normalizeName(raw) : "";
    if (strongEnough(n, qw) && !out.includes(n)) out.push(n);
  }
  return out;
}

/** Whole-phrase test on normalised words. */
function containsPhrase(haystack: string, phrase: string): boolean {
  return ` ${words(haystack).join(" ")} `.includes(` ${phrase} `);
}

function firstSentence(text: string, test: (s: string) => boolean): string | null {
  for (const s of text.split(/(?<=[.!?])\s+|\n+/)) {
    if (test(s)) return s.trim().slice(0, SNIPPET_MAX);
  }
  return null;
}

export function matchAnswer(
  answer: EngineAnswer,
  brand: { names: string[]; domain: string | null },
  ctx: { question: string; competitors: string[] },
): Pick<AiCell, "found" | "how" | "snippet" | "named" | "sources"> {
  const qw = new Set(words(ctx.question));
  const names = brand.names.filter((n) => strongEnough(n, qw));
  const domain = brand.domain;
  const isClientName = (title: string) => names.includes(normalizeName(title));
  const isClientHost = (h: string) => !!domain && onDomain(hostOf(h), domain);

  const linked =
    !!domain &&
    (answer.links.some((l) => isClientHost(l.url || l.domain) || isClientHost(l.domain)) ||
      answer.entities.some((e) => e.domains.some(isClientHost)) ||
      new RegExp(`(^|[^a-z0-9.-])(www\\.)?${domain.replace(/[.]/g, "\\.")}($|[^a-z0-9-])`, "i").test(answer.text));
  const namedInText = names.find((n) => containsPhrase(answer.text, n)) ?? null;
  const namedEntity = answer.entities.some((e) => isClientName(e.title));
  const found = linked || !!namedInText || namedEntity;

  let snippet: string | null = null;
  if (namedInText) snippet = firstSentence(answer.text, (s) => containsPhrase(s, namedInText));
  else if (linked && domain) snippet = firstSentence(answer.text, (s) => s.toLowerCase().includes(domain));

  const named: string[] = [];
  const add = (n: string) => {
    const t = n.trim();
    if (t && !isClientName(t) && !named.some((x) => normalizeName(x) === normalizeName(t)) && named.length < MAX_LIST) named.push(t);
  };
  for (const e of answer.entities) if (!e.domains.some(isClientHost)) add(e.title);
  for (const c of ctx.competitors) {
    const n = normalizeName(c);
    if (n && containsPhrase(answer.text, n)) add(c);
  }

  const sources: string[] = [];
  for (const l of answer.links) {
    const h = hostOf(l.domain || l.url);
    if (h && !isClientHost(h) && !sources.includes(h) && sources.length < MAX_LIST) sources.push(h);
  }

  return { found, how: linked ? "link" : found ? "name" : null, snippet, named, sources };
}
