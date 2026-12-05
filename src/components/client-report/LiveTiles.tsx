import { Delta } from "./Delta";
import { fmtMoney, fmtNumber } from "./format";
import type { ClientReport, LiveSection, LiveTile } from "@/lib/reports/client-report";

const isMoney = (key: LiveTile["key"]) => key === "spend" || key === "cpl";

/** This month so far against the same days of last month. Failed and empty reads say so in the card. */
export function LiveTiles({ live, empty }: { live: LiveSection; empty: ClientReport["empty"] }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-lg font-semibold text-foreground">
        This month so far ({live.currentLabel}) <span className="font-normal text-muted-foreground">vs the same days last month ({live.priorLabel})</span>
      </h2>
      {live.failed ? (
        <p className="mt-3 text-muted-foreground">Couldn&apos;t load this month&apos;s numbers</p>
      ) : empty || live.tiles.length === 0 ? (
        <p className="mt-3 text-muted-foreground">No data for this month yet</p>
      ) : (
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {live.tiles.map((t) => {
            const format = isMoney(t.key) ? fmtMoney : fmtNumber;
            return (
              <div key={t.key} className="rounded-xl border border-border p-3">
                <p className="text-[13px] text-muted-foreground">{t.label}</p>
                {t.value === null ? (
                  <p className="text-2xl font-bold text-muted-foreground">—</p>
                ) : (
                  <p className="text-2xl font-bold tabular-nums text-foreground">{format(t.value)}</p>
                )}
                {t.reason ? (
                  <p className="text-[13px] text-muted-foreground">{t.reason}</p>
                ) : (
                  t.value !== null && <Delta value={t.value} prev={t.prev} lowerIsBetter={t.lowerIsBetter} percent />
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
