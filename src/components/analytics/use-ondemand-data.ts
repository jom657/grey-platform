"use client";

import { useCallback, useEffect, useState, useTransition } from "react";

// Two-layer client cache for the on-demand single-client tabs (Site Health, AI
// Visibility, Rank Tracker, Backlinks):
//   1. an in-memory Map — instant across tab switches within the SPA;
//   2. sessionStorage — instant across full page reloads (no server round-trip).
// The DB snapshot (server side) remains the durable source of truth and is what
// a Refresh writes; these layers just avoid re-hitting the server to read it.
const memCache = new Map<string, unknown>();

function storageKey(key: string) {
  return `ondemand:${key}`;
}

function readCache<T>(key: string): T | undefined {
  if (memCache.has(key)) return memCache.get(key) as T;
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.sessionStorage.getItem(storageKey(key));
    if (raw) {
      const val = JSON.parse(raw) as T;
      memCache.set(key, val);
      return val;
    }
  } catch {
    /* sessionStorage unavailable / bad JSON — ignore */
  }
  return undefined;
}

function writeCache<T>(key: string, val: T) {
  memCache.set(key, val);
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(storageKey(key), JSON.stringify(val));
  } catch {
    /* quota / unavailable — in-memory still holds it */
  }
}

export function useOnDemandData<T>(
  cacheKey: string | null,
  fetcher: (refresh: boolean) => Promise<T>
): { data: T | null; error: string | null; pending: boolean; refresh: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const run = useCallback(
    (refresh: boolean) => {
      if (!cacheKey) return;
      setError(null);
      if (refresh) setData(null);
      startTransition(async () => {
        try {
          const result = await fetcher(refresh);
          writeCache(cacheKey, result);
          setData(result);
        } catch (e) {
          setError(e instanceof Error ? e.message : "Failed to load.");
        }
      });
    },
    [cacheKey, fetcher]
  );

  useEffect(() => {
    if (!cacheKey) return;
    const cached = readCache<T>(cacheKey);
    if (cached !== undefined) {
      // Already loaded this session (tab-switch or reload) — show instantly.
      setData(cached);
      return;
    }
    run(false);
    // Keyed on cacheKey only: fetcher identity changes each render but must not
    // retrigger the load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey]);

  return { data, error, pending, refresh: () => run(true) };
}
