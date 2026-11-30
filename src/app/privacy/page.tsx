// TODO(legal): name the operating company
import type { Metadata } from "next";
import { LegalDocument } from "@/components/legal/LegalDocument";
import { LEGAL_LAST_UPDATED } from "@/content/legal/constants";
import { PRIVACY_MARKDOWN } from "@/content/legal/privacy";
import { getPlatformBrand } from "@/lib/platform/brand";

export function generateMetadata(): Metadata {
  const name = getPlatformBrand().name;
  return {
    title: `Privacy Policy · ${name}`,
    description: `How ${name} collects, uses and protects your information.`,
  };
}

export default function PrivacyPage() {
  return <LegalDocument title={`${getPlatformBrand().name} Privacy Policy`} lastUpdated={LEGAL_LAST_UPDATED} markdown={PRIVACY_MARKDOWN} />;
}
