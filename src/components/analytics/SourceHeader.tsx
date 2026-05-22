"use client";

// Large per-source page header card. Sits directly under SourceTabsBar
// when viewing a single source. Reference: components.jsx `SourceHeader`.
//
// Accepts optional `subtitle` and `right` overrides so individual source
// views can customize the chrome (e.g. Facebook Ads shows "+ Resume
// campaign" instead of the generic "Open in X" link, and a dynamic
// "No active spend · N paused campaigns" subtitle).

import { ExternalLink } from "lucide-react";
import { AnalyticsCard } from "./AnalyticsCard";
import type { SourceMeta } from "./source-registry";

export function SourceHeader({
  meta,
  scopeLabel,
  subtitle: subtitleOverride,
  right: rightOverride,
}: {
  meta: SourceMeta;
  /** "All clients" or the single-client business name — appended to subtitle */
  scopeLabel?: string;
  /** Optional override for the subtitle line under the title. When supplied,
   *  the meta's default subtitle + scopeLabel concatenation is ignored. */
  subtitle?: string;
  /** Optional right-aligned slot. When supplied, replaces the default
   *  "Open in X" link that the meta's `openInUrl` would render. */
  right?: React.ReactNode;
}) {
  const defaultSubtitle = scopeLabel
    ? `${meta.subtitle} · ${scopeLabel}`
    : meta.subtitle;
  const subtitle = subtitleOverride ?? defaultSubtitle;

  const defaultRight = meta.openInUrl ? (
    <a
      href={meta.openInUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 px-3 h-9 text-[12.5px] font-medium text-foreground/85 hover:text-foreground hover:bg-card transition-colors whitespace-nowrap"
    >
      <ExternalLink className="h-3.5 w-3.5" />
      Open in {meta.label}
    </a>
  ) : null;
  const right = rightOverride ?? defaultRight;

  return (
    <AnalyticsCard variant="elevated" className="!p-5">
      <div className="flex items-center gap-4">
        <span
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border"
          style={{
            background: `color-mix(in oklab, ${meta.color} 14%, transparent)`,
            borderColor: `color-mix(in oklab, ${meta.color} 24%, rgba(220,226,222,0.18))`,
            color: meta.color,
            boxShadow: `0 6px 20px -8px color-mix(in oklab, ${meta.color} 35%, transparent)`,
          }}
        >
          {meta.iconUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={meta.iconUrl}
              alt=""
              className="h-5 w-5 object-contain"
              loading="lazy"
            />
          ) : meta.Icon ? (
            <meta.Icon className="h-5 w-5" />
          ) : null}
        </span>
        <div className="flex-1 min-w-0">
          <h2
            className="text-[20px] font-semibold leading-tight tracking-[-0.02em]"
            style={{ color: "var(--text-0, currentColor)" }}
          >
            {meta.label}
          </h2>
          <p
            className="text-[13px] mt-1"
            style={{ color: "var(--text-2, hsl(220 10% 56%))" }}
          >
            {subtitle}
          </p>
        </div>
        {right}
      </div>
    </AnalyticsCard>
  );
}
