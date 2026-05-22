"use client";

import { useMemo, useState } from "react";
import { Compass, ExternalLink } from "lucide-react";
import { AnalyticsCard } from "../AnalyticsCard";
import { SectionHeader, SUBCARD_CHROME, Subsection } from "../primitives";
import { PLATFORM_LOGOS } from "@/lib/analytics/platform-logos";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { GeogridLink } from "@/actions/analytics";

/**
 * Local presence — embedded views of the client's geogrid map(s) and the
 * AdviceLocal citations dashboard. Both come straight from the magnet DB
 * (`clients.geogrid_links` JSON + `clients.advice_local_link`).
 *
 * Some sites reject iframing via X-Frame-Options / CSP. We render the iframe
 * optimistically — when the browser blocks it the user sees a blank pane;
 * the prominent "Open in new tab" link is always available as a fallback.
 */
export function LocalPresenceSection({
  geogridLinks,
  adviceLocalLink,
}: {
  geogridLinks: GeogridLink[];
  adviceLocalLink: string | null;
}) {
  const hasGeogrid = geogridLinks.length > 0;
  const hasAdvice = !!adviceLocalLink;
  const empty = !hasGeogrid && !hasAdvice;

  // First link is the default. State is the URL so React diffs / iframe reloads
  // are clean even when labels change between fetches.
  const [selectedUrl, setSelectedUrl] = useState<string>(
    hasGeogrid ? geogridLinks[0].url : ""
  );

  const selectedLink = useMemo(
    () => geogridLinks.find((l) => l.url === selectedUrl) ?? null,
    [geogridLinks, selectedUrl]
  );

  return (
    <AnalyticsCard accent="emerald" variant="container" className="scroll-mt-24">
      <SectionHeader
        iconImage={PLATFORM_LOGOS.geogrid.url}
        title="Local presence"
        subtitle="Embedded geogrid + AdviceLocal citations"
      />

      {empty ? (
        <div className="rounded-lg border border-dashed border-border/70 p-6 text-center text-[12.5px] text-muted-foreground">
          No Geogrid or AdviceLocal links saved for this client.{" "}
          <span className="block mt-1 text-[11.5px] text-muted-foreground/80">
            Add them under Analytics &rarr; Clients &rarr; Edit.
          </span>
        </div>
      ) : (
        <>
          {hasGeogrid && (
            <Subsection
              label="Geogrid"
              hint={
                geogridLinks.length > 1
                  ? `${geogridLinks.length} locations`
                  : selectedLink?.label
              }
            >
              <div className={`${SUBCARD_CHROME} p-3.5 space-y-3`}>
                <div className="flex items-center gap-2 flex-wrap">
                  {geogridLinks.length > 1 ? (
                    <Select
                      value={selectedUrl}
                      onValueChange={(v) => setSelectedUrl(v)}
                    >
                      <SelectTrigger className="w-full sm:w-[360px] h-8 text-[12.5px]">
                        <SelectValue placeholder="Select location" />
                      </SelectTrigger>
                      <SelectContent>
                        {geogridLinks.map((l) => (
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
                  ) : (
                    <p className="text-[12.5px] font-medium text-foreground/90 truncate">
                      {selectedLink?.label}
                    </p>
                  )}
                  {selectedLink && (
                    <a
                      href={selectedLink.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-auto inline-flex items-center gap-1.5 text-[11.5px] font-medium text-emerald-600 hover:text-emerald-500 dark:text-emerald-300"
                    >
                      Open in new tab
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>

                {selectedLink && (
                  <EmbedFrame
                    key={selectedLink.url}
                    src={selectedLink.url}
                    title={`Geogrid: ${selectedLink.label}`}
                    heightClass="h-[640px]"
                  />
                )}
              </div>
            </Subsection>
          )}

          {hasAdvice && (
            <Subsection label="AdviceLocal citations" hint="Live dashboard">
              <div className={`${SUBCARD_CHROME} p-3.5 space-y-3`}>
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex items-center gap-2 text-[12.5px] font-medium text-foreground/90">
                    <Compass className="h-3.5 w-3.5 text-emerald-500" />
                    Citation health
                  </div>
                  <a
                    href={adviceLocalLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ml-auto inline-flex items-center gap-1.5 text-[11.5px] font-medium text-emerald-600 hover:text-emerald-500 dark:text-emerald-300"
                  >
                    Open in new tab
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <EmbedFrame
                  src={adviceLocalLink}
                  title="AdviceLocal dashboard"
                  heightClass="h-[640px]"
                />
              </div>
            </Subsection>
          )}
        </>
      )}
    </AnalyticsCard>
  );
}

function EmbedFrame({
  src,
  title,
  heightClass,
}: {
  src: string;
  title: string;
  heightClass: string;
}) {
  return (
    <div
      className={`relative w-full overflow-hidden rounded-md border border-border/60 bg-background ${heightClass}`}
    >
      <iframe
        src={src}
        title={title}
        loading="lazy"
        // referrerpolicy "no-referrer" keeps our app URL out of the embedded
        // site's analytics; "allow-popups allow-forms allow-scripts allow-same-origin"
        // keeps iframes from breaking interactive maps that need cross-origin
        // fetches back to their own host.
        sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        className="absolute inset-0 h-full w-full"
      />
    </div>
  );
}
