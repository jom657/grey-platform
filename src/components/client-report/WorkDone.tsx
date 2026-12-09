import { Fragment } from "react";
import { ArrowUpRight } from "lucide-react";
import { fmtDay, safeHref } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

const linkClass = "inline-flex min-h-[44px] items-center underline decoration-border underline-offset-2 hover:text-[color:var(--report-accent)]";

function MaybeLink({ url, children }: { url: string | null; children: React.ReactNode }) {
  const href = safeHref(url);
  if (!href) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
      {children}
    </a>
  );
}

const DAY_MS = 86_400_000;
const utc = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00Z`).getTime();
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** The Monday (ISO week start) of a day, as YYYY-MM-DD. */
const weekStart = (day: string) => iso(utc(day) - ((new Date(utc(day)).getUTCDay() + 6) % 7) * DAY_MS);

type Item = ClientReport["workDone"]["items"][number];

/** Items grouped by ISO week (Monday to Sunday), newest week first; `today` marks its week "This week". */
export function groupByWeek(items: Item[], today?: string): { key: string; heading: string; items: Item[] }[] {
  const sorted = [...items].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  const thisWeek = today ? weekStart(today) : null;
  const groups: { key: string; heading: string; items: Item[] }[] = [];
  for (const it of sorted) {
    const key = weekStart(it.day);
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) {
      g = { key, heading: key === thisWeek ? "This week" : `${fmtDay(key)} to ${fmtDay(iso(utc(key) + 6 * DAY_MS))}`, items: [] };
      groups.push(g);
    }
    g.items.push(it);
  }
  return groups;
}

function WorkItem({ item }: { item: Item }) {
  const shares = (item.shares ?? []).filter((s) => !s.hidden);
  return (
    <li className="flex gap-3 py-2.5 text-[15px] leading-snug sm:gap-4">
      <span className="w-12 shrink-0 pt-px tabular-nums text-muted-foreground sm:w-14">{fmtDay(item.day)}</span>
      <div className="min-w-0 text-foreground">
        <MaybeLink url={item.url}>{item.text}</MaybeLink>
        {safeHref(item.url) && <ArrowUpRight aria-hidden className="ml-1 inline h-3.5 w-3.5 align-[-2px] text-muted-foreground" />}
        {shares.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Shared on{" "}
            {shares.map((s, j) => (
              <Fragment key={`${s.channel}-${j}`}>
                {j > 0 && ", "}
                <MaybeLink url={s.url}>{s.channel}</MaybeLink>
              </Fragment>
            ))}
          </p>
        )}
      </div>
    </li>
  );
}

/**
 * The dated list of work for the month; hidden when there's none. Only http(s) urls become links.
 * With `limit` (the Overview) it is a short flat list; without it (the Work view) every item, grouped by week.
 */
export function WorkDone({
  workDone,
  subtitle,
  title = "What we did",
  limit,
  seeAllHref,
  today,
}: {
  workDone: ClientReport["workDone"];
  subtitle: string;
  title?: string;
  /** Show only this many (the Overview): open section, and a "See all work" link when `seeAllHref` is set. */
  limit?: number;
  seeAllHref?: string;
  /** YYYY-MM-DD; the week it falls in is headed "This week" (live reports only). */
  today?: string;
}) {
  const all = workDone.items.filter((i) => !i.hidden);
  if (all.length === 0) return null;
  const short = limit !== undefined;
  return (
    <section className="report-card">
      <h2 className="text-[17px] font-semibold tracking-tight text-foreground">{title}</h2>
      <p className="mb-2 mt-0.5 text-sm text-muted-foreground">{subtitle}</p>
      {short ? (
        <ul className="divide-y divide-[color:var(--rp-line)]">
          {all.slice(0, limit).map((item, i) => (
            <WorkItem key={`${item.day}-${item.ref?.refId ?? i}`} item={item} />
          ))}
        </ul>
      ) : (
        groupByWeek(all, today).map((g) => (
          <div key={g.key} className="mt-3 first:mt-0">
            <h3 className="text-sm font-semibold tabular-nums text-muted-foreground">{g.heading}</h3>
            <ul className="divide-y divide-[color:var(--rp-line)]">
              {g.items.map((item, i) => (
                <WorkItem key={`${item.day}-${item.ref?.refId ?? i}`} item={item} />
              ))}
            </ul>
          </div>
        ))
      )}
      {short && seeAllHref && (
        <a href={seeAllHref} className="mt-1 inline-flex min-h-[44px] items-center text-sm font-medium text-foreground underline decoration-[color:var(--report-accent)] decoration-2 underline-offset-4">
          See all work
        </a>
      )}
      {!short && workDone.more > 0 && <p className="mt-3 text-sm text-muted-foreground">And {workDone.more} more</p>}
    </section>
  );
}
