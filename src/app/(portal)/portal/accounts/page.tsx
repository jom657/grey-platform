import { redirect } from "next/navigation";

// Accounts moved into Settings. Every query key (google=, meta=, focus=, ...) is kept.
export default async function PortalAccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (k === "tab") continue;
    for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) q.append(k, x);
  }
  q.set("tab", "accounts");
  redirect(`/portal/settings?${q.toString()}`);
}
