"use client";

// Keeps the list of builds on screen fresh: read again when it opens (going back can show an old page), when
// asked, and every RUN_POLL_MS while a build is working. followBuilds holds the logic without React, so it
// is tested directly; the hook only connects it to the page.
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { listWebsiteBuilds } from "@/actions/websites";
import { RUN_POLL_MS } from "@/components/agency-agents/chat-state";
import type { BuildSummary } from "@/lib/websites/read";

const MINUTE_MS = 60_000;

export type BuildsState = {
  rows: BuildSummary[];
  /** Why the list can't be read any more (the reader lost access). The rows are gone then. */
  refused: string | null;
  /** What "2 minutes ago" is counted from. It moves on while the page stays open. */
  now: number;
};

export function followBuilds(first: BuildSummary[], agencyId: string | null) {
  let state: BuildsState = { rows: first, refused: null, now: Date.now() };
  const listeners = new Set<() => void>();
  let isOpen = false;
  let clock: ReturnType<typeof setInterval> | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;
  // Reads are numbered as they are asked, so an older answer never replaces a newer one.
  let asked = 0;
  let shown = 0;

  function set(next: Partial<BuildsState>) {
    state = { ...state, ...next, now: Date.now() };
    for (const l of listeners) l();
  }

  function stopPolling() {
    if (poll) clearInterval(poll);
    poll = null;
  }

  function stop() {
    stopPolling();
    if (clock) clearInterval(clock);
    clock = null;
  }

  /** The timer runs only while a build is working. */
  function pollIfWorking() {
    if (!state.rows.some((b) => b.running)) return stopPolling();
    if (poll) return;
    let busy = false;
    poll = setInterval(() => {
      if (busy) return;
      busy = true;
      void reload().finally(() => {
        busy = false;
      });
    }, RUN_POLL_MS);
  }

  /** A failed read is quiet: the rows on screen stay, and the next turn tries again. */
  async function reload(): Promise<void> {
    if (!isOpen || state.refused !== null) return;
    const turn = ++asked;
    let res: Awaited<ReturnType<typeof listWebsiteBuilds>>;
    try {
      res = await listWebsiteBuilds({ agencyId: agencyId ?? undefined });
    } catch {
      return;
    }
    if (!isOpen || state.refused !== null || turn <= shown) return;
    shown = turn;
    if ("error" in res) {
      stop();
      set({ rows: [], refused: res.error });
      return;
    }
    set({ rows: res });
    pollIfWorking();
  }

  return {
    state: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Starts keeping up; returns the way to stop. */
    open() {
      isOpen = true;
      if (state.refused === null) {
        clock = setInterval(() => set({}), MINUTE_MS);
        pollIfWorking();
        void reload();
      }
      return () => {
        isOpen = false;
        stop();
      };
    },
    reload,
  };
}

/** `first` are the page's rows; new ones from the page (another agency) start over. */
export function useWebsiteBuilds(first: BuildSummary[], agencyId: string | null) {
  const list = useMemo(() => followBuilds(first, agencyId), [first, agencyId]);
  const state = useSyncExternalStore(list.subscribe, list.state, list.state);
  useEffect(() => list.open(), [list]);
  return { ...state, reload: list.reload };
}
