"use client";

// Visits from AI assistants across the clients in view: total, change, top sources and clients.
import type { OverviewBoard } from "@/lib/analytics/overview-board";
import { fmtNum } from "../number-format";
import { BarList, ChartCard, DeltaPill } from "../source-primitives";

export function AiTrafficCard({
  ai,
  windowLabel,
  onOpenClient,
}: {
  ai: OverviewBoard["aiTraffic"];
  windowLabel: string;
  onOpenClient: (id: string) => void;
}) {
  const empty = ai.current === 0 && ai.prior === 0;
  const n = ai.clientsWithoutGa;
  return (
    <ChartCard title="AI search traffic" subtitle="Visits from ChatGPT, Perplexity, Gemini and other AI assistants">
      {empty ? (
        <p className="py-3 text-center text-[13px] text-muted-foreground">No visits from AI assistants this period.</p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[26px] font-bold leading-[1.1] tabular-nums tracking-tight text-foreground">{fmtNum(ai.current)}</span>
            <DeltaPill current={ai.current} prior={ai.covered ? ai.prior : null} />
            <span className="text-[12.5px] text-muted-foreground">{windowLabel}</span>
          </div>
          {ai.bySource.length > 0 && <BarList data={ai.bySource.map((s) => ({ label: s.source, value: s.sessions }))} />}
          {ai.byClient.length > 0 && (
            <div>
              <p className="mb-2 text-[13px] font-medium text-foreground">Top clients</p>
              <ul className="grid gap-1">
                {ai.byClient.map((c) => (
                  <li key={c.clientId}>
                    <button
                      type="button"
                      onClick={() => onOpenClient(c.clientId)}
                      className="flex w-full items-center justify-between gap-3 rounded-[10px] px-2 py-1 text-left text-[13.5px] hover:bg-[var(--an-sunk)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="truncate text-muted-foreground" title={c.businessName}>
                        {c.businessName}
                      </span>
                      <span className="font-semibold tabular-nums text-foreground">{fmtNum(c.sessions)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {n > 0 && (
        <p className="mt-3 text-[12.5px] text-muted-foreground">
          {n} {n === 1 ? "client has" : "clients have"} no Google Analytics linked
        </p>
      )}
    </ChartCard>
  );
}
