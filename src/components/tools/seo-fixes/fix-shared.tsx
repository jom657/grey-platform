"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import type { SeoFixType, SeoLiveCheck } from "@prisma/client";

export const TYPE_LABEL: Record<SeoFixType, string> = {
  TITLE_META: "Title / meta",
  SCHEMA: "Schema",
  REFRESH: "Refresh",
  CHECK_INDEXING: "Check indexing",
};

export const TYPE_CHIP: Record<SeoFixType, string> = {
  TITLE_META: "bg-primary/12 text-primary ring-primary/25",
  SCHEMA: "bg-violet-500/12 text-violet-600 dark:text-violet-300 ring-violet-500/25",
  REFRESH: "bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25",
  CHECK_INDEXING: "bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25",
};

export const FIX_TYPES: SeoFixType[] = ["TITLE_META", "SCHEMA", "REFRESH", "CHECK_INDEXING"];
export const SCAN_TYPES: SeoFixType[] = ["TITLE_META", "SCHEMA", "REFRESH"];

export function TypeChip({ type }: { type: SeoFixType }) {
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${TYPE_CHIP[type]}`}>
      {TYPE_LABEL[type]}
    </span>
  );
}

export function LiveChip({ state }: { state: SeoLiveCheck | null }) {
  if (!state) return null;
  const map: Record<SeoLiveCheck, [string, string]> = {
    LIVE: ["Live", "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25"],
    PENDING: ["Checking…", "bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/25"],
    NOT_FOUND: ["Not found on page yet", "bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25"],
  };
  const [label, cls] = map[state];
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${cls}`}>{label}</span>;
}

export function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname === "/" ? `${u.hostname.replace(/^www\./, "")}/` : u.pathname;
  } catch {
    return url;
  }
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          toast.error("Couldn't copy. Select the text and copy it by hand.");
        }
      }}
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium text-primary ring-1 ring-inset ring-primary/25 hover:bg-primary/10"
    >
      {done ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      {done ? "Copied" : label}
    </button>
  );
}

export const fmtPct = (n: number) => `${(n * 100).toFixed(1)}%`;
export const fmtSigned = (n: number, digits = 0) => `${n > 0 ? "+" : ""}${n.toFixed(digits)}`;

/** Per-viewer conveniences only: never required for the page to work. */
export function readPref(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function writePref(key: string, value: string | null) {
  try {
    if (value == null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* storage blocked */
  }
}
