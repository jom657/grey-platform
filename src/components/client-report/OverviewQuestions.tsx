// The client report Overview's answers to what an owner asks (Jom, 2026-12-09): am I getting more
// customers, is it worth it, can people find me. Replaces the four headline boxes. Every part is left
// out when it has no data: never a 0 or "Not connected". A drop is quiet, never red.
import { Star } from "lucide-react";
import { AnimatedNumber } from "@/components/analytics/AnimatedNumber";
import { MapGridSummary } from "@/components/map-grids/MapGridSummary";
import { gridsWithScans } from "@/lib/map-grids/scans";
import type { MapGridView } from "@/lib/map-grids/types";
import type { Channel, ReportQuestions } from "@/lib/reports/questions";
import { changeText, fmtDay, fmtMoney, fmtNumber } from "./format";

/** The words that differ between a month (live or built) and a published period. */
export type QuestionWords = {
  /** "vs October" / "vs the period before". */
  compare: string;
  /** "Same month last year" / "Same period last year". */
  lastYear: string;
  /** "this month" / "this period". */
  newIn: string;
  /** "since the start of the month" / "since the start of the period". */
  since: string;
};

const SECTION = "report-card";
const CHANNEL_LABEL: Record<Channel, string> = { lsa: "Local Services", "google-ads": "Google Ads", "facebook-ads": "Facebook" };
/** A gain, in the agency accent (darkened or lightened to read as text); a drop stays muted, never red. */
const GOOD = "report-good";

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** "+5" / "−2" (a true minus) / "No change"; null with nothing to compare. */
function delta(value: number, prev: number | null): { text: string; good: boolean } | null {
  if (prev === null) return null;
  const d = Math.round(value - prev);
  if (d === 0) return { text: "No change", good: false };
  return d > 0 ? { text: `+${fmtNumber(d)}`, good: true } : { text: `−${fmtNumber(-d)}`, good: false };
}

function Change({ value, prev, suffix }: { value: number; prev: number | null; suffix?: string }) {
  const d = delta(value, prev);
  if (!d) return null;
  return (
    <p className={`mt-2 text-sm tabular-nums ${d.good ? GOOD : "text-muted-foreground"}`}>
      {d.text}
      {suffix && d.text !== "No change" ? ` ${suffix}` : ""}
    </p>
  );
}

function Heading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="mb-4">
      <h2 className="text-[17px] font-semibold tracking-tight text-foreground">{title}</h2>
      <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>
    </div>
  );
}

/** The stats as sunk tiles inside the card: stacked on a phone, side by side from 560px. */
function Stats({ children, count }: { children: React.ReactNode; count: number }) {
  const cols = count >= 3 ? "min-[560px]:grid-cols-2 min-[900px]:grid-cols-3" : count === 2 ? "min-[560px]:grid-cols-2" : "";
  return <div className={`grid grid-cols-1 gap-2 ${cols}`}>{children}</div>;
}

const TILE = "report-well sm:p-5";

function Big({ value, unit }: { value: string; unit: string }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <span className="text-[34px] font-semibold leading-none tracking-tight tabular-nums text-foreground sm:text-[40px]">
        <AnimatedNumber value={value} />
      </span>
      <span className="text-[15px] text-foreground">{unit}</span>
    </p>
  );
}

export function CustomersSection({ q, words }: { q: NonNullable<ReportQuestions["customers"]>; words: QuestionWords }) {
  const { leads, calls, byChannel, latest } = q;
  const count = (leads ? 1 : 0) + (calls ? 1 : 0);
  return (
    <section className={SECTION} data-question="customers">
      <Heading title="Your customers" subtitle="New leads and calls, and where they came from" />
      {count > 0 && (
        <Stats count={count}>
          {leads && (
            <div className={TILE}>
              <Big value={fmtNumber(leads.value)} unit={plural(leads.value, "lead", "leads")} />
              <Change value={leads.value} prev={leads.prev} suffix={words.compare} />
              {byChannel.length > 0 && (
                <p className="mt-2 text-sm text-muted-foreground">
                  {byChannel.map((c, i) => (
                    <span key={c.channel} className="whitespace-nowrap">
                      {i > 0 && " · "}
                      {CHANNEL_LABEL[c.channel]} <span className="tabular-nums text-foreground">{fmtNumber(c.n)}</span>
                    </span>
                  ))}
                </p>
              )}
              {leads.lastYear !== null && (
                <p className="mt-1 text-sm text-muted-foreground">
                  {words.lastYear}: <span className="tabular-nums text-foreground">{fmtNumber(leads.lastYear)}</span>
                </p>
              )}
            </div>
          )}
          {calls && (
            <div className={TILE}>
              <Big value={fmtNumber(calls.value)} unit={`${plural(calls.value, "call", "calls")} from your Google profile`} />
              <Change value={calls.value} prev={calls.prev} suffix={words.compare} />
              {calls.lastYear !== null && (
                <p className="mt-1 text-sm text-muted-foreground">
                  {words.lastYear}: <span className="tabular-nums text-foreground">{fmtNumber(calls.lastYear)}</span>
                </p>
              )}
            </div>
          )}
        </Stats>
      )}
      {latest.length > 0 && (
        <div className="mt-5">
          <h3 className="mb-1 text-sm font-medium text-muted-foreground">Latest Local Services leads</h3>
          <ul className="grid gap-x-8 min-[760px]:grid-cols-2">
            {latest.map((l, i) => (
              <li key={`${l.at}-${i}`} className="flex min-h-[44px] items-center justify-between gap-3 border-b border-[color:var(--rp-line)] py-2 text-[15px] last:border-b-0">
                <span className="min-w-0 truncate text-foreground">{l.name}</span>
                <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{fmtDay(l.at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function ValueSection({ q }: { q: NonNullable<ReportQuestions["value"]> }) {
  return (
    <section className={SECTION} data-question="value">
      <Heading title="Worth it" subtitle="What each new lead cost from your ads" />
      <h3 className="mb-2 text-sm font-medium text-muted-foreground">Cost per lead</h3>
      <ul className={`grid grid-cols-1 gap-2 ${q.byChannel.length >= 3 ? "min-[560px]:grid-cols-3" : q.byChannel.length === 2 ? "min-[560px]:grid-cols-2" : ""}`}>
        {q.byChannel.map((c) => {
          const cheaper = c.prev !== null && Math.round(c.costPerLead) < Math.round(c.prev);
          return (
            <li key={c.channel} className="report-well flex items-baseline justify-between gap-3 min-[560px]:block">
              <span className="text-[15px] text-foreground min-[560px]:text-sm min-[560px]:text-muted-foreground">{CHANNEL_LABEL[c.channel]}</span>{" "}
              <span className="text-right min-[560px]:mt-1 min-[560px]:block min-[560px]:text-left">
                <span className="text-xl font-semibold tabular-nums text-foreground min-[560px]:text-[26px]">{fmtMoney(c.costPerLead)}</span>
                {c.prev !== null && <span className={`block text-sm tabular-nums ${cheaper ? GOOD : "text-muted-foreground"}`}>was {fmtMoney(c.prev)}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function trafficPart(n: { value: number; prev: number | null }, unit: string) {
  const change = changeText(n.value, n.prev, "percent");
  return (
    <span className="whitespace-nowrap">
      <span className="tabular-nums text-foreground">{fmtNumber(n.value)}</span> {unit}
      {change.text && <span className={change.good ? ` ${GOOD}` : ""}> ({change.text.toLowerCase()})</span>}
    </span>
  );
}

export function FoundSection({ q, words, grids, mapHref }: { q: ReportQuestions["found"] | undefined; words: QuestionWords; grids?: MapGridView[]; mapHref?: string }) {
  const hasMap = gridsWithScans(grids).length > 0;
  const pageOne = q?.pageOne ?? null;
  const rating = q?.rating ?? null;
  const traffic = q?.traffic ?? null;
  if (!pageOne && !rating && !traffic && !hasMap) return null;
  const count = (pageOne ? 1 : 0) + (rating ? 1 : 0);
  return (
    <section className={SECTION} data-question="found">
      <Heading title="Found on Google" subtitle="Where you show up when people search" />
      {count > 0 && (
        <Stats count={count}>
          {pageOne && (
            <div className={TILE}>
              <Big value={fmtNumber(pageOne.value)} unit={`${plural(pageOne.value, "search", "searches")} on page 1`} />
              <Change value={pageOne.value} prev={pageOne.prev} suffix={words.since} />
            </div>
          )}
          {rating && (
            <div className={TILE}>
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span className="inline-flex items-baseline gap-1.5 text-[34px] font-semibold leading-none tracking-tight tabular-nums text-foreground sm:text-[40px]">
                  <Star className="h-6 w-6 self-center fill-current report-accent-ink" aria-hidden />
                  {rating.average.toFixed(1)}
                </span>
                <span className="text-[15px] text-foreground">
                  · {fmtNumber(rating.total)} {plural(rating.total, "review", "reviews")}
                </span>
              </p>
              {rating.newInPeriod > 0 && <p className={`mt-1 text-sm ${GOOD}`}>+{fmtNumber(rating.newInPeriod)} {words.newIn}</p>}
            </div>
          )}
        </Stats>
      )}
      {traffic && (
        <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">
          {traffic.searchClicks && trafficPart(traffic.searchClicks, "clicks from Google")}
          {traffic.searchClicks && traffic.visits && " · "}
          {traffic.visits && trafficPart(traffic.visits, "website visits")}
        </p>
      )}
      {hasMap && <MapGridSummary grids={grids} more={mapHref ? { href: mapHref } : undefined} className="mt-6" />}
    </section>
  );
}
