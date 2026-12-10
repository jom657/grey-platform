"use client";

// To review (open fixes, biggest gain first) and History (done and skipped) on the portal's SEO Fixes
// page. A row opens the fix panel on the portal actions; a read-only viewer sees it without buttons.
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { FixRow } from "@/actions/seo-fixes";
import { FixQueue } from "@/components/tools/seo-fixes/FixQueue";
import { FixPanel } from "@/components/tools/seo-fixes/FixPanel";
import type { SeoFixHost } from "@/components/tools/seo-fixes/seo-fix-actions";
import type { Paged } from "@/lib/tool-pages/types";
import { ToolPager } from "../ToolPager";
import { portalSeoFixActions, teamHostSeoFixActions } from "./portal-seo-actions";

export function SeoFixesList({
  tab,
  paged,
  canWrite,
  host,
}: {
  tab: "review" | "history";
  paged: Paged<FixRow>;
  canWrite: boolean;
  host: SeoFixHost;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      <FixQueue rows={paged.items} onOpen={setOpen} showClient />
      <ToolPager tab={tab} paged={paged} noun="fixes" />
      <FixPanel
        fixId={open}
        onClose={() => setOpen(null)}
        onChanged={() => router.refresh()}
        actions={host === "team" ? teamHostSeoFixActions : portalSeoFixActions}
        host={host}
        readOnly={!canWrite}
      />
    </div>
  );
}
