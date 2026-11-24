import type { Metadata } from "next";
import { LegalDocument } from "@/components/legal/LegalDocument";
import { LEGAL_LAST_UPDATED } from "@/content/legal/constants";
import { PRIVACY_MARKDOWN } from "@/content/legal/privacy";

export const metadata: Metadata = {
  title: "Privacy Policy · MagnetOS",
  description: "How MagnetOS collects, uses and protects your information.",
};

export default function PrivacyPage() {
  return <LegalDocument title="MagnetOS Privacy Policy" lastUpdated={LEGAL_LAST_UPDATED} markdown={PRIVACY_MARKDOWN} />;
}
