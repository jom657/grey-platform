import { cache } from "react";
import type { Metadata } from "next";
import { getAccessPage } from "@/actions/client-access-public";
import { AccessPage } from "@/components/client-access/AccessPage";
import { AccessNotActive } from "@/components/client-access/AccessNotActive";
import { NEUTRAL_ICON } from "@/lib/platform/neutral-icon";

// The client's access page (no login). The token is a secret: never logged; a revoked link, an
// archived client or an unknown token all get the same neutral page with no agency or client
// name. No platform brand anywhere. The proxy adds `Cache-Control: private, no-store` and
// `X-Robots-Tag` for /access/.

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }> };


// One read per request: generateMetadata and the page share it (one rate-limit count). Stored rows
// only; the page component starts the Google check after it loads.
const load = cache((token: string) => getAccessPage(token));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await load((await params).token);
  const robots = { index: false, follow: false };
  if (!page.ok) return { title: "Link not active", robots, icons: { icon: NEUTRAL_ICON } };
  return { title: page.agency.name, robots, icons: { icon: page.agency.logoUrl ?? NEUTRAL_ICON } };
}

export default async function ClientAccessPage({ params }: Props) {
  const { token } = await params;
  const page = await load(token);
  if (!page.ok) return <AccessNotActive message={page.error} />;
  return <AccessPage token={token} page={page} />;
}
