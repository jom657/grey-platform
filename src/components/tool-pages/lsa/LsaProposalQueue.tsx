"use client";

// The To review tab of the portal's Local Services Ads page: ratings the AI proposed for leads,
// newest first. Submit sends the rating to Google (once: a second submit is "Already handled");
// Dismiss drops the proposal. Both are portal actions that check the agency owns the account.
import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dismissPortalLsaProposal, submitPortalLsaProposal } from "@/actions/portal-tools/lsa";
import type { LsaReviewItem } from "@/lib/tool-pages/lsa";
import { portalErrorText, type Paged } from "@/lib/tool-pages/types";
import { ToolPager } from "../ToolPager";

type Result = { ok: true } | { ok: false; error: string };

function ProposalChip({ proposal }: { proposal: "GOOD" | "BAD" }) {
  const bad = proposal === "BAD";
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
        bad
          ? "bg-rose-500/12 text-rose-600 ring-rose-500/25 dark:text-rose-400"
          : "bg-emerald-500/12 text-emerald-600 ring-emerald-500/25 dark:text-emerald-400"
      }`}
    >
      {bad ? "Bad lead" : "Good lead"}
    </span>
  );
}

export function LsaProposalQueue({ paged, canWrite }: { paged: Paged<LsaReviewItem>; canWrite: boolean }) {
  const router = useRouter();
  const [busy, start] = useTransition();

  function run(fn: () => Promise<Result>, success: string) {
    start(async () => {
      try {
        const res = await fn();
        if (!res.ok) {
          toast.error(res.error);
          return;
        }
        toast.success(success);
        router.refresh();
      } catch {
        toast.error(portalErrorText("other"));
      }
    });
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        A bad rating disputes the lead with Google for a credit. Nothing is sent until you click Submit.
      </p>
      <ul className="space-y-3">
        {paged.items.map((p) => (
          <li key={p.leadId} className="space-y-2 rounded-lg border border-border bg-card p-4">
            <div className="flex flex-wrap items-center gap-2">
              <ProposalChip proposal={p.proposal} />
              <p className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                {p.businessName}
                {p.service ? <span className="font-normal text-muted-foreground"> · {p.service}</span> : null}
              </p>
              <Link
                href={`/portal/tools/lsa/${p.lsaCustomerId}/leads/${p.leadId}`}
                className="inline-flex items-center gap-0.5 text-[12px] font-medium text-primary hover:underline"
              >
                Open lead <ChevronRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            {p.preview ? <p className="line-clamp-2 text-[13px] leading-relaxed text-foreground">{p.preview}</p> : null}
            <p className="text-[12px] text-muted-foreground">
              {p.reasonCategory ? `${p.reasonCategory.replace(/_/g, " ").toLowerCase()}` : "No reason given"}
              {p.confidence != null ? ` · ${p.confidence}% sure` : ""}
              {p.rationale ? ` · ${p.rationale}` : ""}
            </p>
            {canWrite ? (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => run(() => submitPortalLsaProposal(p.lsaCustomerId, p.leadId), "Rating sent to Google")}
                >
                  Submit to Google
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => run(() => dismissPortalLsaProposal(p.lsaCustomerId, p.leadId), "Proposal dismissed")}
                >
                  Dismiss
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <ToolPager tab="review" paged={paged} noun="leads" />
    </div>
  );
}
