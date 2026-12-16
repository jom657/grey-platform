import type { Metadata } from "next";
import type { ReactNode } from "react";
import { NEUTRAL_ICON } from "@/lib/platform/neutral-icon";

// Public pages agencies open from a link: keep our name out of the page metadata.
export const metadata: Metadata = {
  description: "Connect your Google account",
  robots: { index: false, follow: false },
  icons: { icon: NEUTRAL_ICON },
};

export default function ConnectLayout({ children }: { children: ReactNode }) {
  return children;
}
