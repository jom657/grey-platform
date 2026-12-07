"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Loader2, MapPin, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  DEFAULT_GRID_SIZE,
  DEFAULT_RADIUS_MILES,
  estimateScanCostUsd,
  GRID_SIZES,
  MAX_KEYWORDS,
  RADIUS_MAX_MILES,
  RADIUS_MIN_MILES,
} from "@/lib/map-grids/constants";
import type { MapGridView } from "@/lib/map-grids/types";

export type GbpPick = { name: string; title: string; address: string | null; placeId: string | null };

export type LocatedPick = {
  title: string;
  address: string | null;
  lat: number;
  lng: number;
  placeId: string | null;
  cid: string | null;
};

export type MapGridFormInput = {
  label: string;
  businessName: string;
  address: string | null;
  placeId: string | null;
  cid: string | null;
  centerLat: number;
  centerLng: number;
  gridSize: 3 | 5 | 7;
  radiusMiles: number;
  keywords: string[];
};

export type LocateFn = (input: { placeId?: string; query?: string }) => Promise<
  { ok: true; business: LocatedPick } | { ok: false; error: string }
>;

const TYPE_IT = "__type__";

/** Unique keywords, one per line, in order. */
export function parseKeywords(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const k = line.trim();
    if (!k || seen.has(k.toLowerCase())) continue;
    seen.add(k.toLowerCase());
    out.push(k);
  }
  return out;
}

export function formatScanEstimate(size: number, keywordCount: number): string {
  const n = Math.max(keywordCount, 1);
  const cost = estimateScanCostUsd(size, n);
  return `≈ $${cost.toFixed(2)} per scan (${size * size} points × ${n} keyword${n === 1 ? "" : "s"})`;
}

/**
 * Set up or edit a Map rank grid (spec §7): pick a linked Google Business Profile or type
 * "business name, city", Find business, confirm, then size, radius and keywords. The parent
 * owns saving; `onSubmit` gets the full input and whether to run a scan right after.
 */
export function MapGridSetupForm({
  initial,
  gbpLocations,
  locate,
  onSubmit,
  onCancel,
}: {
  initial?: MapGridView;
  gbpLocations: GbpPick[];
  locate: LocateFn;
  onSubmit: (input: MapGridFormInput, runNow: boolean) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [source, setSource] = useState<string>(gbpLocations.length ? gbpLocations[0].name : TYPE_IT);
  const [query, setQuery] = useState("");
  const [located, setLocated] = useState<LocatedPick | null>(
    initial
      ? {
          title: initial.businessName,
          address: initial.address,
          lat: initial.centerLat,
          lng: initial.centerLng,
          placeId: initial.placeId,
          cid: initial.cid,
        }
      : null
  );
  const [label, setLabel] = useState(initial?.label ?? "");
  const [gridSize, setGridSize] = useState<3 | 5 | 7>((initial?.gridSize as 3 | 5 | 7) ?? DEFAULT_GRID_SIZE);
  const [radius, setRadius] = useState(String(initial?.radiusMiles ?? DEFAULT_RADIUS_MILES));
  const [keywordText, setKeywordText] = useState(initial?.keywords.join("\n") ?? "");
  const [finding, setFinding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [findError, setFindError] = useState<string | null>(null);

  const keywords = useMemo(() => parseKeywords(keywordText), [keywordText]);
  const radiusNum = Number(radius);
  const geometryChanged =
    !!initial &&
    !!located &&
    (located.lat !== initial.centerLat ||
      located.lng !== initial.centerLng ||
      gridSize !== initial.gridSize ||
      radiusNum !== initial.radiusMiles);

  async function find() {
    setFindError(null);
    const gbp = gbpLocations.find((g) => g.name === source);
    let input: { placeId?: string; query?: string };
    if (gbp) {
      input = gbp.placeId
        ? { placeId: gbp.placeId }
        : { query: [gbp.title, gbp.address].filter(Boolean).join(", ").slice(0, 200) };
    } else {
      const q = query.trim();
      if (q.length < 3) {
        setFindError("Type the business name and city");
        return;
      }
      input = { query: q };
    }
    setFinding(true);
    try {
      const r = await locate(input);
      if (r.ok) {
        setLocated(r.business);
        if (!label.trim()) setLabel(r.business.title.slice(0, 80));
      } else {
        setFindError(r.error);
      }
    } catch {
      setFindError("Couldn't look up that business. Try again.");
    } finally {
      setFinding(false);
    }
  }

  function validate(): string | null {
    if (!located) return "Find the business first";
    if (!label.trim()) return "Give the grid a label";
    if (!Number.isFinite(radiusNum) || radiusNum < RADIUS_MIN_MILES || radiusNum > RADIUS_MAX_MILES) {
      return `Radius must be ${RADIUS_MIN_MILES} to ${RADIUS_MAX_MILES} miles`;
    }
    if (keywords.length === 0) return "Add at least one keyword";
    if (keywords.length > MAX_KEYWORDS) return `Use up to ${MAX_KEYWORDS} keywords`;
    if (keywords.some((k) => k.length > 80)) return "Keywords can be up to 80 characters";
    return null;
  }

  async function submit(runNow: boolean) {
    const problem = validate();
    setError(problem);
    if (problem || !located) return;
    setSaving(true);
    try {
      const err = await onSubmit(
        {
          label: label.trim(),
          businessName: located.title,
          address: located.address,
          placeId: located.placeId,
          cid: located.cid,
          centerLat: located.lat,
          centerLng: located.lng,
          gridSize,
          radiusMiles: radiusNum,
          keywords,
        },
        runNow
      );
      if (err) setError(err);
    } catch {
      setError("Couldn't save the grid. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
      noValidate
    >
      <div className="space-y-2">
        <Label className="text-[13px]">Business</Label>
        {located ? (
          <div className="flex items-start gap-3 rounded-xl border border-border/60 bg-muted/50 px-3.5 py-3">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13.5px] font-medium text-foreground">{located.title}</p>
              {located.address && <p className="truncate text-[12.5px] text-muted-foreground">{located.address}</p>}
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => setLocated(null)}>
              Change
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            {gbpLocations.length > 0 && (
              <select
                value={source}
                onChange={(e) => setSource(e.target.value)}
                aria-label="Linked Google Business Profile"
                className="h-9 w-full rounded-[var(--radius-input,10px)] border border-input bg-background px-2.5 text-[13px] text-foreground"
              >
                {gbpLocations.map((g) => (
                  <option key={g.name} value={g.name}>
                    {g.title}
                    {g.address ? ` · ${g.address}` : ""}
                  </option>
                ))}
                <option value={TYPE_IT}>Type a business name and city</option>
              </select>
            )}
            <div className="flex flex-col gap-2 sm:flex-row">
              {source === TYPE_IT && (
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void find();
                    }
                  }}
                  placeholder="Business name, city"
                  aria-label="Business name, city"
                  maxLength={200}
                  className="min-w-0 flex-1 text-[13px]"
                />
              )}
              <Button type="button" variant="outline" onClick={() => void find()} disabled={finding}>
                {finding ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />}
                Find business
              </Button>
            </div>
            {findError && <p className="text-[12.5px] text-bad">{findError}</p>}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="map-grid-label" className="text-[13px]">Label</Label>
        <Input
          id="map-grid-label"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={80}
          placeholder="Main location"
          className="text-[13px]"
        />
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-2">
          <Label className="text-[13px]">Grid size</Label>
          <div className="inline-flex rounded-lg bg-muted p-0.5 text-[13px]" role="group" aria-label="Grid size">
            {GRID_SIZES.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={gridSize === s}
                onClick={() => setGridSize(s)}
                className={cn(
                  "rounded-md px-3 py-1 tabular-nums transition-colors",
                  gridSize === s ? "bg-card font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {s}×{s}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="map-grid-radius" className="text-[13px]">Radius (miles)</Label>
          <Input
            id="map-grid-radius"
            type="number"
            inputMode="decimal"
            min={RADIUS_MIN_MILES}
            max={RADIUS_MAX_MILES}
            step={0.5}
            value={radius}
            onChange={(e) => setRadius(e.target.value)}
            className="w-32 text-[13px] tabular-nums"
          />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <Label htmlFor="map-grid-keywords" className="text-[13px]">Keywords, one per line</Label>
          <span
            className={cn("text-[12px] tabular-nums", keywords.length > MAX_KEYWORDS ? "text-bad" : "text-muted-foreground")}
          >
            {keywords.length} of {MAX_KEYWORDS}
          </span>
        </div>
        <Textarea
          id="map-grid-keywords"
          value={keywordText}
          onChange={(e) => setKeywordText(e.target.value)}
          rows={4}
          placeholder={"emergency plumber\nwater heater repair"}
          className="text-[13px]"
        />
      </div>

      <div className="space-y-1 rounded-xl bg-muted/60 px-3.5 py-3 text-[12.5px]">
        <p className="font-medium tabular-nums text-foreground">{formatScanEstimate(gridSize, keywords.length)}</p>
        <p className="text-muted-foreground">Runs monthly. You can also run a scan now (once a day).</p>
      </div>

      {geometryChanged && (
        <p className="flex items-start gap-2 rounded-xl bg-[var(--warn-soft)] px-3.5 py-2.5 text-[12.5px] text-warn">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          This starts a new Before: the next scan becomes the new starting point.
        </p>
      )}

      {error && (
        <p role="alert" className="text-[12.5px] text-bad">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="button" variant="outline" onClick={() => void submit(true)} disabled={saving}>
          Save and run now
        </Button>
        <Button type="submit" disabled={saving}>
          {saving && <Loader2 className="animate-spin" aria-hidden />}
          Save
        </Button>
      </div>
    </form>
  );
}
