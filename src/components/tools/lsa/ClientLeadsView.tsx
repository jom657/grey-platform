"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft,
  RefreshCw,
  Search,
  ChevronRight,
  Settings2,
  Phone,
  MessageSquare,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  LsaPanel,
  LeadAvatar,
  LeadStatusChip,
  formatMessageDate,
  leadTitle,
} from "@/components/lsa/lsa-ui";
import {
  reconcileClientLsaMessages,
  type LsaLeadListItem,
} from "@/actions/lsa-automation";

function RatingCell({ lead }: { lead: LsaLeadListItem }) {
  if (lead.feedbackSubmitted && lead.rating) {
    const bad = lead.rating === "BAD";
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1 ring-inset ${
          bad
            ? "bg-rose-500/12 text-rose-600 dark:text-rose-400 ring-rose-500/25"
            : "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25"
        }`}
      >
        Rated {lead.rating}
        {bad && lead.reasonCategory ? ` · ${lead.reasonCategory}` : ""}
      </span>
    );
  }
  if (lead.ratingProposal) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-amber-600 dark:text-amber-400 ring-1 ring-inset ring-amber-500/25">
        Proposed {lead.ratingProposal}
      </span>
    );
  }
  return <span className="text-muted-foreground/50">—</span>;
}

export function ClientLeadsView({
  lsaCustomerId,
  businessName,
  leads,
}: {
  lsaCustomerId: string;
  businessName: string;
  leads: LsaLeadListItem[];
}) {
  const [query, setQuery] = useState("");
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return leads;
    return leads.filter(
      (l) =>
        (leadTitle(l.contactName, l.serviceId) ?? "").toLowerCase().includes(q) ||
        (l.preview ?? "").toLowerCase().includes(q) ||
        l.googleLeadId.includes(q)
    );
  }, [leads, query]);

  function reconcile() {
    startTransition(async () => {
      const res = await reconcileClientLsaMessages(lsaCustomerId);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success(
        `Pulled ${res.leads} leads · ${res.withMessages} with messages` +
          (res.savedRecordings > 0 ? ` · ${res.savedRecordings} recording${res.savedRecordings === 1 ? "" : "s"} saved` : "")
      );
      router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/tools/lsa"
          className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          All accounts
        </Link>
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5 h-8"
          disabled={pending}
          onClick={reconcile}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} />
          Reconcile
        </Button>
      </div>

      <LsaPanel>
        <div className="flex items-center gap-3 px-5 pt-5 pb-4">
          <LeadAvatar id={lsaCustomerId} name={businessName} />
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold tracking-tight truncate">
              {businessName}
            </h2>
            <p className="text-[11px] text-muted-foreground tabular-nums">
              LSA #{lsaCustomerId} · {leads.length} lead{leads.length === 1 ? "" : "s"}
            </p>
          </div>
        </div>

        <div className="px-5 pb-3">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search leads by service, message, or lead ID…"
              className="h-9 pl-9"
            />
          </div>
        </div>

        {leads.length === 0 ? (
          <div className="px-6 py-16 text-center text-[12.5px] text-muted-foreground">
            No leads synced yet. Hit Reconcile to pull the latest from Google.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse">
              <thead>
                <tr className="border-b border-border/50 [&>th]:h-10 [&>th]:px-5 [&>th]:text-left [&>th]:text-[11px] [&>th]:font-medium [&>th]:uppercase [&>th]:tracking-[0.08em] [&>th]:text-muted-foreground">
                  <th>Lead</th>
                  <th>Type</th>
                  <th>Date</th>
                  <th>Status</th>
                  <th>Rating</th>
                  <th className="!text-right" />
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-12 text-center text-[12.5px] text-muted-foreground">
                      No leads match &ldquo;{query}&rdquo;.
                    </td>
                  </tr>
                ) : (
                  filtered.map((lead) => {
                    return (
                      <tr
                        key={lead.id}
                        className="group h-[64px] border-b border-border/30 last:border-0 transition-colors hover:bg-muted/25"
                      >
                        <td className="px-5">
                          <Link
                            href={`/tools/lsa/${lsaCustomerId}/leads/${lead.id}`}
                            className="flex items-center gap-3 min-w-0"
                          >
                            <LeadAvatar id={lead.id} name={leadTitle(lead.contactName, lead.serviceId)} />
                            <div className="min-w-0">
                              <div className="text-[13.5px] font-semibold truncate leading-tight">
                                {leadTitle(lead.contactName, lead.serviceId)}
                              </div>
                              {lead.preview && (
                                <div className="text-[11.5px] text-muted-foreground truncate leading-tight mt-0.5 max-w-[320px]">
                                  {lead.preview}
                                </div>
                              )}
                            </div>
                          </Link>
                        </td>
                        <td className="px-5">
                          <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
                            {lead.leadType === "PHONE_CALL" ? (
                              <>
                                <Phone className="h-3 w-3" />
                                Call
                              </>
                            ) : (
                              <>
                                <MessageSquare className="h-3 w-3" />
                                Message
                              </>
                            )}
                            {lead.creditState === "CREDITED" ? (
                              <span className="ml-1 rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/25">
                                Credited
                              </span>
                            ) : (
                              lead.leadCharged && (
                                <span className="ml-1 rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-600 dark:text-amber-400 ring-1 ring-inset ring-amber-500/25">
                                  Charged
                                </span>
                              )
                            )}
                          </span>
                        </td>
                        <td className="px-5 text-[12px] text-muted-foreground tabular-nums whitespace-nowrap">
                          {formatMessageDate(lead.lastMessageAt)}
                        </td>
                        <td className="px-5">
                          <LeadStatusChip status={lead.status} />
                        </td>
                        <td className="px-5 text-[12px]">
                          <RatingCell lead={lead} />
                        </td>
                        <td className="px-5">
                          <div className="flex justify-end">
                            <Link
                              href={`/tools/lsa/${lsaCustomerId}/leads/${lead.id}`}
                              className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-600 dark:text-emerald-400 hover:gap-1.5 transition-all"
                            >
                              Details
                              <ChevronRight className="h-3.5 w-3.5" />
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </LsaPanel>

      <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
        <Settings2 className="h-3.5 w-3.5" />
        Configure auto-reply, auto-rate & alerts from the{" "}
        <Link href="/tools/lsa" className="underline hover:text-foreground">
          accounts list
        </Link>
        .
      </p>
    </div>
  );
}
