// The dark band at the top of the analytics panel: a tile (red chart icon for all clients, the
// client's initials for one), the title and subtitle, and the controls on the right.
import type { ReactNode } from "react";
import { LineChart } from "lucide-react";

/** First letters of the first two words, else the first two letters ("Summit Roofing" → "SR"). */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

export function AnalyticsBand({
  title,
  subtitle,
  tile,
  right,
}: {
  title: string;
  subtitle: string;
  tile: { kind: "icon" } | { kind: "initials"; text: string };
  right?: ReactNode;
}) {
  return (
    <div className="an-band">
      {tile.kind === "icon" ? (
        <span className="an-band-tile icon" aria-hidden="true">
          <LineChart className="h-6 w-6" />
        </span>
      ) : (
        <span className="an-band-tile initials" aria-hidden="true">{tile.text}</span>
      )}
      <div className="min-w-[200px] flex-1">
        <h1 className="truncate text-[22px] font-semibold leading-tight tracking-tight" title={title}>
          {title}
        </h1>
        {subtitle && <p className="mt-0.5 truncate text-[14px] text-white/65">{subtitle}</p>}
      </div>
      {right && <div className="flex flex-wrap items-center justify-end gap-2">{right}</div>}
    </div>
  );
}
