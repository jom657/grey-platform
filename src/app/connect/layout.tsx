import type { Metadata } from "next";
import type { ReactNode } from "react";

// Public pages agencies open from a link: keep our name out of the page metadata.
export const metadata: Metadata = {
  description: "Connect your Google account",
  robots: { index: false, follow: false },
};

export default function ConnectLayout({ children }: { children: ReactNode }) {
  return children;
}
