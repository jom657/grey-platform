"use client";

// The bar our team sees above the agency's portal while working inside it: which agency,
// the switcher, quick links to the team tools, and the way back. Never shown to agency staff.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { setAgencyScope } from "@/actions/agencies";
import { AgencySwitcher, type SwitcherAgency } from "@/components/shared/AgencySwitcher";

export function PortalTeamBar({
  agency,
  agencies,
  isAdmin,
}: {
  agency: { id: string; name: string };
  agencies: SwitcherAgency[];
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  function back() {
    start(async () => {
      await setAgencyScope(null);
      router.push("/admin/agencies");
    });
  }

  const links = [
    { href: "/tools/content", label: "Tools" },
    { href: "/health", label: "Health" },
    { href: "/projects", label: "Projects" },
    ...(isAdmin ? [{ href: "/admin/settings", label: "Settings" }] : []),
  ];

  return (
    <div
      role="region"
      aria-label="Team working in this agency"
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-primary/10 px-4 py-2 text-sm sm:px-6"
    >
      <div className="flex min-w-0 items-center gap-3">
        <p className="min-w-0 truncate text-foreground">
          You&apos;re working in <span className="font-semibold">{agency.name}</span>
        </p>
        <div className="w-48 shrink-0">
          <AgencySwitcher agencies={agencies} current={agency.id} variant="bar" />
        </div>
      </div>
      <nav aria-label="Team" className="flex flex-wrap items-center gap-1">
        {links.map((l) => (
          <Button key={l.href} asChild variant="ghost" size="sm">
            <Link href={l.href}>{l.label}</Link>
          </Button>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={back} disabled={pending}>
          <ArrowLeft className="h-4 w-4" />
          Back to all agencies
        </Button>
      </nav>
    </div>
  );
}
