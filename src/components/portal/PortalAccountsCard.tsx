// Setup tab: which sources are linked for this client. Linking itself happens on the Clients page.
import Link from "next/link";
import { Check } from "lucide-react";
import type { PlatformLinks } from "@/lib/analytics/types";

const SOURCES: { key: keyof PlatformLinks; label: string }[] = [
  { key: "gsc", label: "Search Console" },
  { key: "ga", label: "Google Analytics 4" },
  { key: "googleAds", label: "Google Ads" },
  { key: "lsa", label: "Local Services Ads" },
  { key: "gbp", label: "Business Profile" },
  { key: "fb", label: "Facebook Ads" },
];

export function PortalAccountsCard({
  links,
  changeHref = "/portal",
}: {
  links: PlatformLinks | null;
  changeHref?: string;
}) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-base font-semibold tracking-tight text-foreground">
        Accounts
      </h2>
      {!links && (
        <p className="mt-3 text-sm text-muted-foreground">
          Couldn&apos;t check the accounts right now.
        </p>
      )}
      {links && (
        <ul className="mt-3 divide-y divide-border">
          {SOURCES.map((s) => {
            const on = !!links[s.key];
            return (
              <li
                key={s.key}
                className="flex items-center justify-between py-2 text-sm"
              >
                <span className="text-foreground">{s.label}</span>
                {on ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                    <Check className="h-3.5 w-3.5" aria-hidden />
                    Linked
                  </span>
                ) : (
                  <span className="text-muted-foreground">Not linked</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Link
        href={changeHref}
        className="mt-3 inline-flex min-h-[44px] items-center text-sm font-medium text-primary hover:underline"
      >
        Change accounts
      </Link>
    </section>
  );
}
