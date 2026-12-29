"use client";

// Follows one website build on screen: the event stream of a running reply, a quiet re-read every
// RUN_POLL_MS in case an event was missed, and sending and stopping. followBuild holds the logic without
// React, so it is tested directly; the hook only connects it to the page.
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { getWebsiteBuild, sendWebsiteMessage, stopWebsiteRun } from "@/actions/websites";
import {
  RUN_POLL_MS,
  activeReply,
  applyChatEvent,
  newLiveRun,
  shouldReload,
  type LiveRun,
} from "@/components/agency-agents/chat-state";
import type { ChatEvent } from "@/lib/agency-agents/chat-events";
import type { BuildView } from "@/lib/websites/read";

export const FAILED = "Something went wrong. Please try again.";
const RECONNECT_MS = 3_000;

export type BuildState = {
  view: BuildView;
  /** The reply being followed. It stays until a re-read shows no reply is queued or running any more. */
  live: LiveRun | null;
  /** The build can't be read any more (deleted, or the reader lost access). */
  lost: boolean;
};

/** The build with no reply queued or running: what is left on screen when it can't be read any more. */
const atRest = (view: BuildView): BuildView => {
  const active = activeReply(view);
  return { ...view, running: false, messages: view.messages.map((m) => (m === active ? { ...m, status: null } : m)) };
};

export function followBuild(first: BuildView) {
  const running = activeReply(first);
  let state: BuildState = { view: first, live: running && newLiveRun(running.id), lost: false };
  const listeners = new Set<() => void>();
  let isOpen = false;
  let source: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;
  // Reads are numbered as they are asked. An answer counts only when it was asked after `shown`.
  let asked = 0;
  let shown = 0;

  function set(next: Partial<BuildState>) {
    state = { ...state, ...next };
    for (const l of listeners) l();
  }

  function closeStream() {
    source?.close();
    source = null;
    if (retry) clearTimeout(retry);
    retry = null;
  }

  function stopFollowing() {
    closeStream();
    if (poll) clearInterval(poll);
    poll = null;
  }

  function openStream() {
    closeStream();
    const mine = new EventSource(`/api/websites/builds/${encodeURIComponent(first.id)}/events`);
    source = mine;
    mine.onmessage = (msg) => {
      if (source !== mine || !state.live) return;
      let event: ChatEvent;
      try {
        event = JSON.parse(msg.data) as ChatEvent;
      } catch {
        return;
      }
      const live = applyChatEvent(state.live, event);
      if (live !== state.live) set({ live });
      if (!shouldReload(live)) return;
      // The run ended: read the saved reply. An answer asked before now may still show it running.
      closeStream();
      shown = asked;
      void reload();
    };
    mine.onerror = () => {
      // The browser retries a dropped stream by itself. A refused one is tried again a little later,
      // by a re-read that opens the stream again if the reply is still going.
      if (source !== mine || mine.readyState !== EventSource.CLOSED) return;
      closeStream();
      retry = setTimeout(() => {
        retry = null;
        void reload();
      }, RECONNECT_MS);
    };
  }

  /** Opens the stream and the timer that are missing. */
  function follow() {
    if (!source) openStream();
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

  /** Reads the build again and shows it. A failed read is quiet: while a reply is live the timer tries again. */
  async function reload(): Promise<void> {
    if (state.lost) return;
    const turn = ++asked;
    let res: Awaited<ReturnType<typeof getWebsiteBuild>>;
    try {
      res = await getWebsiteBuild(first.id);
    } catch {
      return;
    }
    if (!isOpen || state.lost || turn <= shown) return;
    shown = turn;
    if ("error" in res) {
      stopFollowing();
      set({ view: atRest(state.view), live: null, lost: true });
      return;
    }
    const active = activeReply(res);
    if (!active) {
      stopFollowing();
      set({ view: res, live: null });
      return;
    }
    const same = state.live?.messageId === active.id && !state.live.ended;
    // The stream carries the build's events, so another reply only needs a new snapshot.
    if (!same) closeStream();
    set({ view: res, live: same ? state.live : newLiveRun(active.id) });
    follow();
  }

  return {
    state: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Starts following; returns the way to stop. Reads the build once, as going back can show an old page. */
    open() {
      isOpen = true;
      if (state.live) follow();
      void reload();
      return () => {
        isOpen = false;
        stopFollowing();
      };
    },
    /** A message was sent and this reply is queued: follow it and show it. */
    async sent(messageId: string) {
      if (!isOpen || state.lost) return;
      shown = asked;
      closeStream();
      set({ live: newLiveRun(messageId) });
      follow();
      await reload();
    },
    reload,
  };
}

export function useWebsiteBuild(initial: BuildView) {
  const [build] = useState(() => followBuild(initial));
  const { view, live, lost } = useSyncExternalStore(build.subscribe, build.state, build.state);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);

  useEffect(() => build.open(), [build]);

  /** True when the message was sent; else the reason is shown and the draft stays. */
  async function send(text: string): Promise<boolean> {
    setSending(true);
    try {
      const res = await sendWebsiteMessage({ buildId: view.id, text });
      if ("error" in res) {
        toast.error(res.error);
        // Somebody else may have started a reply: show it.
        void build.reload();
        return false;
      }
      void build.sent(res.messageId);
      return true;
    } catch {
      toast.error(FAILED);
      // It may have arrived all the same.
      void build.reload();
      return false;
    } finally {
      setSending(false);
    }
  }

  async function stop() {
    setStopping(true);
    try {
      const res = await stopWebsiteRun(view.id);
      if ("error" in res) toast.error(res.error);
      // Show the stopped reply (or that the build is gone) now rather than waiting for the stream's event.
      await build.reload();
    } catch {
      toast.error(FAILED);
    } finally {
      setStopping(false);
    }
  }

  return { view, live, lost, running: live !== null, sending, stopping, send, stop };
}
