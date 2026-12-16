import type { Metadata } from "next";
import type { ReactNode } from "react";
import { NEUTRAL_ICON } from "@/lib/platform/neutral-icon";

// Opened from email links, by clients too: don't show the platform's tab icon.
export const metadata: Metadata = { icons: { icon: NEUTRAL_ICON } };

export default function UnsubscribeLayout({ children }: { children: ReactNode }) {
  return children;
}
