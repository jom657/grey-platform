"use client";

import { useEffect } from "react";

/** Opens the print dialog once, after the page has mounted (the "Save as PDF" link). */
export function PrintOnLoad() {
  useEffect(() => {
    const t = window.setTimeout(() => window.print(), 400);
    return () => window.clearTimeout(t);
  }, []);
  return null;
}
