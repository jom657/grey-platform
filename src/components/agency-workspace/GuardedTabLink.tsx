"use client";

// A client page tab link that asks before leaving unsaved report edits (see unsaved-changes.ts).
import Link from "next/link";
import type { ComponentProps } from "react";
import { confirmLeave } from "./unsaved-changes";

export function GuardedTabLink({ current, ...props }: ComponentProps<typeof Link> & { current: boolean }) {
  return (
    <Link
      {...props}
      onClick={(e) => {
        if (!current && !confirmLeave()) e.preventDefault();
      }}
    />
  );
}
