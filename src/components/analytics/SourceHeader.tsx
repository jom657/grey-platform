"use client";

// One-row header for a source page: a small sunk tile with the red line icon, the source name,
// a muted subtitle and an optional right slot ("Open in …" by default). The band above already
// names the client, so there is no scope pill.

import { ExternalLink } from "lucide-react";
import type { SourceMeta } from "./source-registry";

export function SourceHeader({
  meta,
  subtitle: subtitleOverride,
  right: rightOverride,
  clientFacing = false,
}: {
  meta: SourceMeta;
  /** Kept for API compatibility; the band names the client. */
  scopeLabel?: string;
  /** Replaces the source's default subtitle. */
  subtitle?: string;
  /** Replaces the default "Open in …" link. */
  right?: React.ReactNode;
  /** The client's report link: name only, no subtitle, no "Open in" link or CTA. */
  clientFacing?: boolean;
}) {
  const subtitle = clientFacing ? null : subtitleOverride ?? meta.subtitle;
  const defaultRight = meta.openInUrl ? (
    <a
      href={meta.openInUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[12px] border border-border bg-card px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground"
    >
      <ExternalLink className="h-3.5 w-3.5" />
      Open in {meta.label}
    </a>
  ) : null;
  const right = clientFacing ? null : rightOverride ?? defaultRight;

  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] bg-[var(--an-sunk)] text-[var(--an-series)]">
        <meta.Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[18px] font-semibold leading-tight tracking-tight text-foreground">{meta.label}</h2>
        {subtitle && <p className="mt-0.5 truncate text-[13.5px] text-muted-foreground">{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}
