// TODO(legal): name the operating company
import type { Metadata } from "next";
import { LegalDocument } from "@/components/legal/LegalDocument";
import { LEGAL_LAST_UPDATED } from "@/content/legal/constants";
import { TERMS_MARKDOWN } from "@/content/legal/terms";
import { getPlatformBrand } from "@/lib/platform/brand";

export function generateMetadata(): Metadata {
  const name = getPlatformBrand().name;
  return {
    title: `Terms of Service · ${name}`,
    description: `The terms that govern your use of ${name}.`,
  };
}

export default function TermsPage() {
  return <LegalDocument title={`${getPlatformBrand().name} Terms of Service`} lastUpdated={LEGAL_LAST_UPDATED} markdown={TERMS_MARKDOWN} />;
}
