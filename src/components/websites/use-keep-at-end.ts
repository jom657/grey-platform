"use client";

// Keeps the newest message in view on a page that scrolls in the app's own <main>, unless the reader has
// scrolled up. `list` goes on the messages, `end` on an empty element after them whose scroll margin
// leaves room for the composer.
import { useCallback, useEffect, useRef } from "react";

export function useKeepAtEnd() {
  const list = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);

  const toEnd = useCallback(() => {
    atEnd.current = true;
    end.current?.scrollIntoView({ block: "nearest" });
  }, []);

  useEffect(() => {
    const page = list.current?.closest("main");
    if (!list.current || !page) return;
    const onScroll = () => {
      if (end.current) atEnd.current = end.current.getBoundingClientRect().bottom <= page.getBoundingClientRect().bottom;
    };
    // Every way the chat grows: a new message, live text, a picture that has loaded.
    const grown = new ResizeObserver(() => {
      if (atEnd.current) toEnd();
    });
    page.addEventListener("scroll", onScroll, { passive: true });
    grown.observe(list.current);
    return () => {
      page.removeEventListener("scroll", onScroll);
      grown.disconnect();
    };
  }, [toEnd]);

  return { list, end, toEnd };
}
