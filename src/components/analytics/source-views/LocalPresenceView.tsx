"use client";

// Local Presence per-source view. Renders embedded Geogrid maps and the
// AdviceLocal citations dashboard for the selected client. The underlying
// data (geogrid_links JSON + advice_local_link) lives on the magnet
// `clients` row; the dispatcher passes it down as `LocalPresence` from
// `getClientLocalPresence`.
//
// Visible only on the single-client view (the source tab itself is hidden
// upstream when no client is selected).

import { useMemo, useState } from "react";
import { Compass, ExternalLink, MapPin } from "lucide-react";
import { SourceHeader } from "../SourceHeader";
import {
  ChartCard,
  EmptyStateCard,
  Chip,
} from "../source-primitives";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { SourceMeta } from "../source-registry";
import type { GeogridLink, LocalPresence } from "@/actions/analytics";

export function LocalPresenceView({
  data,
  meta,
  scopeLabel,
}: {
  data: LocalPresence | null;
  meta: SourceMeta;
  scopeLabel?: string;
}) {
  const geogridLinks: GeogridLink[] = data?.geogridLinks ?? [];
  const adviceLocalLink = data?.adviceLocalLink ?? null;
  const hasGeogrid = geogridLinks.length > 0;
  const hasAdvice = !!adviceLocalLink;
  const empty = !hasGeogrid && !hasAdvice;

  return (
    <div className="space-y-5">
      <SourceHeader meta={meta} scopeLabel={scopeLabel} />

      {empty ? (
        <EmptyStateCard
          icon={MapPin}
          iconColor="var(--c-organic, #36d399)"
          title="No local presence links yet"
          description={
            data
              ? "No Geogrid or AdviceLocal links saved for this client. Add them under Analytics → Clients → Edit."
              : "Local Presence is only available on a single-client view. Pick a client from the filter chip above to surface their Geogrid maps + AdviceLocal dashboard."
          }
        />
      ) : (
        <>
          {hasGeogrid && (
            <GeogridCard links={geogridLinks} />
          )}
          {hasAdvice && <AdviceLocalCard url={adviceLocalLink!} />}
        </>
      )}
    </div>
  );
}

// ── Geogrid map embed ────────────────────────────────────────────────────────

function GeogridCard({ links }: { links: GeogridLink[] }) {
  const [selectedUrl, setSelectedUrl] = useState<string>(links[0].url);
  const selected = useMemo(
    () => links.find((l) => l.url === selectedUrl) ?? null,
    [links, selectedUrl]
  );
  return (
    <ChartCard
      title="Geogrid"
      subtitle={selected?.label ?? undefined}
      right={
        <div className="flex items-center gap-2">
          <Chip>
            {links.length} location{links.length === 1 ? "" : "s"}
          </Chip>
          {selected && (
            <a
              href={selected.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 px-2.5 h-7 text-[11.5px] font-medium text-foreground/85 hover:text-foreground hover:bg-card/40 transition-colors whitespace-nowrap"
            >
              Open in new tab
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      }
    >
      {links.length > 1 && (
        <div className="mb-3">
          <Select value={selectedUrl} onValueChange={setSelectedUrl}>
            <SelectTrigger className="w-full sm:w-[360px] h-9 text-[12.5px]">
              <SelectValue placeholder="Select location" />
            </SelectTrigger>
            <SelectContent>
              {links.map((l) => (
                <SelectItem
                  key={l.url}
                  value={l.url}
                  className="text-[12.5px]"
                >
                  {l.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {selected && (
        <EmbedFrame
          key={selected.url}
          src={selected.url}
          title={`Geogrid: ${selected.label}`}
          heightClass="h-[640px]"
        />
      )}
    </ChartCard>
  );
}

// ── AdviceLocal citations embed ──────────────────────────────────────────────

function AdviceLocalCard({ url }: { url: string }) {
  return (
    <ChartCard
      title="AdviceLocal citations"
      subtitle="Live citation health dashboard"
      right={
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 px-2.5 h-7 text-[11.5px] font-medium text-foreground/85 hover:text-foreground hover:bg-card/40 transition-colors whitespace-nowrap"
        >
          <Compass className="h-3 w-3" />
          Open in new tab
          <ExternalLink className="h-3 w-3" />
        </a>
      }
    >
      <EmbedFrame src={url} title="AdviceLocal dashboard" heightClass="h-[640px]" />
    </ChartCard>
  );
}

// ── Iframe with safe sandbox flags ───────────────────────────────────────────

function EmbedFrame({
  src,
  title,
  heightClass,
}: {
  src: string;
  title: string;
  heightClass: string;
}) {
  // Some embedded sites reject iframing via X-Frame-Options / CSP. The
  // iframe renders optimistically; when the browser blocks it the user
  // sees a blank pane and the "Open in new tab" link is always available
  // as a fallback. `referrerPolicy="no-referrer"` keeps our app URL out
  // of the embedded host's analytics.
  return (
    <div
      className={`relative w-full overflow-hidden rounded-md border border-border/60 bg-background ${heightClass}`}
    >
      <iframe
        src={src}
        title={title}
        loading="lazy"
        sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        className="absolute inset-0 h-full w-full"
      />
    </div>
  );
}
