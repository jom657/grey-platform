"use client";

// Keeps the newest message in view on a page that scrolls in the app's own <main>, until the reader
// scrolls up. keepAtEnd holds the logic without React, so it is tested directly; the hook only hands it
// the parts of the page.
import { useCallback, useEffect, useRef } from "react";

/** The room between the last message and the composer. */
const GAP = 16;

export type ChatParts = {
  /** What scrolls. */
  page: HTMLElement;
  list: HTMLElement;
  /** An empty element right after the messages. */
  end: HTMLElement;
  /** Sticks to the bottom of the page, over whatever is there. */
  composer: HTMLElement;
  /** The build's details: above the chat on a small screen, so it moves the messages. */
  panel: HTMLElement;
};

export function keepAtEnd({ page, list, end, composer, panel }: ChatParts) {
  let following = true;
  let top = page.scrollTop;
  let panelHeight = 0;

  function toEnd() {
    following = true;
    // The composer grows with what is typed in it, so the room for it is measured each time.
    end.style.scrollMarginBottom = `${composer.offsetHeight + GAP}px`;
    end.scrollIntoView({ block: "nearest" });
    top = page.scrollTop;
  }

  // Only a scroll up stops the following. The end may also be out of sight because the chat has grown
  // since (a second picture), and the ResizeObserver is about to bring it back.
  function onScroll() {
    const up = page.scrollTop < top;
    top = page.scrollTop;
    if (end.getBoundingClientRect().bottom <= composer.getBoundingClientRect().top) following = true;
    else if (up) following = false;
  }

  // Everything that can push the last message behind the composer: a new message, live text, a picture that
  // has loaded, a longer draft, the panel. But someone who opens the panel wants to look at it.
  const resized = new ResizeObserver((entries) => {
    const opened = panel.offsetHeight > panelHeight && entries.every((e) => e.target === panel);
    panelHeight = panel.offsetHeight;
    if (following && !opened) toEnd();
  });
  page.addEventListener("scroll", onScroll, { passive: true });
  for (const part of [list, composer, panel]) resized.observe(part);

  return {
    toEnd,
    stop() {
      page.removeEventListener("scroll", onScroll);
      resized.disconnect();
    },
  };
}

/** Put `list`, `end`, `composer` and `panel` on those parts; `toEnd` goes to the end and follows again. */
export function useKeepAtEnd() {
  const list = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const keeper = useRef<ReturnType<typeof keepAtEnd> | null>(null);

  useEffect(() => {
    const page = list.current?.closest("main");
    if (!page || !list.current || !end.current || !composer.current || !panel.current) return;
    const mine = keepAtEnd({ page, list: list.current, end: end.current, composer: composer.current, panel: panel.current });
    keeper.current = mine;
    return () => {
      keeper.current = null;
      mine.stop();
    };
  }, []);

  const toEnd = useCallback(() => keeper.current?.toEnd(), []);
  return { list, end, composer, panel, toEnd };
}
