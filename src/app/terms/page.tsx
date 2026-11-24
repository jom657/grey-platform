import type { Metadata } from "next";
import { LegalDocument } from "@/components/legal/LegalDocument";
import { LEGAL_LAST_UPDATED } from "@/content/legal/constants";
import { TERMS_MARKDOWN } from "@/content/legal/terms";

export const metadata: Metadata = {
  title: "Terms of Service · MagnetOS",
  description: "The terms that govern your use of MagnetOS.",
};

export default function TermsPage() {
  return <LegalDocument title="MagnetOS Terms of Service" lastUpdated={LEGAL_LAST_UPDATED} markdown={TERMS_MARKDOWN} />;
}
