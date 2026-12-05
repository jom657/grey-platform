import { Fragment } from "react";
import { fmtDay, safeHref } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

const linkClass = "underline decoration-border underline-offset-2 hover:text-[color:var(--report-accent)]";

function MaybeLink({ url, children }: { url: string | null; children: React.ReactNode }) {
  const href = safeHref(url);
  if (!href) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
      {children}
    </a>
  );
}

/** The dated list of work for the month; hidden when there's none. Only http(s) urls become links. */
export function WorkDone({ workDone, subtitle }: { workDone: ClientReport["workDone"]; subtitle: string }) {
  const items = workDone.items.filter((i) => !i.hidden);
  if (items.length === 0) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-lg font-semibold text-foreground">What we did</h2>
      <p className="mb-3 text-sm text-muted-foreground">{subtitle}</p>
      <ul className="divide-y divide-border/60">
        {items.map((item, i) => {
          const shares = (item.shares ?? []).filter((s) => !s.hidden);
          return (
            <li key={`${item.day}-${item.ref?.refId ?? i}`} className="flex gap-4 py-2 text-[15px]">
              <span className="w-14 shrink-0 tabular-nums text-muted-foreground">{fmtDay(item.day)}</span>
              <div className="min-w-0 text-foreground">
                <MaybeLink url={item.url}>{item.text}</MaybeLink>
                {safeHref(item.url) && <span aria-hidden className="ml-1 text-muted-foreground">↗</span>}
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
        })}
      </ul>
      {workDone.more > 0 && <p className="mt-2 text-sm text-muted-foreground">and {workDone.more} more</p>}
    </section>
  );
}
