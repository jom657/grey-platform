"use client";

// The client's access page (/access/<token>), phone first. Only the agency shows: its logo or
// initial, name and accent (as --client-accent on the .client-surface wrapper). Rows open one
// at a time; every change comes back from the server as fresh public items. The server renders
// the stored rows; the check against Google starts after mount, and open rows read "Checking"
// while it runs.
import { useEffect, useState, type CSSProperties } from "react";
import { AccessRow, checkable } from "./AccessRow";
import { refreshAccessItems } from "@/actions/client-access-public";
import { accentPair } from "@/lib/client-access/accent-contrast";
import type { PublicAccessItem, PublicAccessPage } from "@/lib/client-access/public";

type Props = { token: string; page: PublicAccessPage };

function summary(items: PublicAccessItem[]): { done: number; offered: number } {
  const counted = items.filter((i) => i.state !== "SKIPPED");
  return { done: counted.filter((i) => i.state === "DONE").length, offered: counted.length };
}

export function AccessPage({ token, page }: Props) {
  const [items, setItems] = useState(page.items);
  const [checking, setChecking] = useState(() => page.items.some(checkable));
  const [openItem, setOpenItem] = useState<string | null>(() => page.items.find((i) => i.state !== "DONE" && i.state !== "SKIPPED")?.item ?? null);
  const { agency, businessName } = page;

  useEffect(() => {
    if (!page.items.some(checkable)) return;
    let live = true;
    refreshAccessItems(token)
      .then((res) => {
        if (live && res.items) setItems(res.items);
      })
      .catch(() => {})
      .finally(() => {
        if (live) setChecking(false);
      });
    return () => {
      live = false;
    };
  }, [token, page.items]);
  const { done, offered } = summary(items);
  const allSet = items.length > 0 && items.every((i) => i.state === "DONE" || i.state === "SKIPPED");
  const pct = offered ? Math.round((done / offered) * 100) : 0;
  const pair = accentPair(agency.accent);
  const style = { "--client-accent": pair.accent, "--client-accent-foreground": pair.foreground } as CSSProperties;

  return (
    <div className="client-surface min-h-dvh bg-background text-foreground" style={style}>
      <header className="flex h-14 items-center gap-2.5 border-b border-border px-4 sm:px-6">
        {agency.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- agency logo is an external URL
          <img src={agency.logoUrl} alt={agency.name} className="h-8 w-8 rounded-lg object-contain" />
        ) : (
          <div
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-[color:var(--client-accent)] text-sm font-bold text-[color:var(--client-accent-foreground)]"
            aria-hidden
          >
            {agency.name.trim().charAt(0).toUpperCase()}
          </div>
        )}
        <span className="min-w-0 truncate text-sm font-semibold tracking-tight text-foreground">{agency.name}</span>
      </header>

      <main className="mx-auto w-full max-w-xl px-4 pb-16 pt-6 sm:px-6 sm:pt-10">
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-[28px]">Give {agency.name} access</h1>
        <p className="mt-1 text-[15px] text-muted-foreground">
          <span className="text-foreground">{businessName}</span> · <span className="tabular-nums">{done} of {offered} done</span>
        </p>
        <div
          className="mt-4 h-2 w-full overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={offered}
          aria-valuenow={done}
          aria-label={`${done} of ${offered} done`}
        >
          <div className="h-full rounded-full bg-[color:var(--client-accent)] transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>

        {allSet && (
          <p role="status" className="mt-6 rounded-2xl border border-border bg-card px-4 py-4 text-center text-[15px] font-semibold text-foreground">
            All set. Thank you!
          </p>
        )}

        {items.length === 0 ? (
          <p className="mt-6 text-sm text-muted-foreground">There&apos;s nothing to set up right now.</p>
        ) : (
          <ul className="mt-6 overflow-hidden rounded-2xl border border-border bg-card">
            {items.map((item) => (
              <AccessRow
                key={item.item}
                token={token}
                item={item}
                checking={checking}
                open={openItem === item.item}
                onToggle={() => setOpenItem((cur) => (cur === item.item ? null : item.item))}
                onItems={setItems}
              />
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
