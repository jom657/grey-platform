"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Building } from "lucide-react";
import { setAgencyScope } from "@/actions/agencies";
import { Button } from "@/components/ui/button";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";

/** Shown instead of a page that's only for our own company while viewing a white-label agency. */
export function CompanyOnlyPage() {
  const router = useRouter();
  const [pending, start] = useTransition();

  function switchToMagnet() {
    start(async () => {
      await setAgencyScope(HOUSE_AGENCY_ID);
      router.refresh();
    });
  }

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 p-12 text-center">
      <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground ring-1 ring-inset ring-border">
        <Building className="h-5 w-5" />
      </span>
      <p className="text-base font-semibold">This page is only for Magnet</p>
      <p className="text-sm text-muted-foreground">Switch to Magnet to open it.</p>
      <Button size="sm" onClick={switchToMagnet} disabled={pending} className="mt-1">
        Switch to Magnet
      </Button>
    </div>
  );
}
