"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { History, Loader2, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { reconcileWhatsappMessages, type WhatsappNumberRow } from "@/actions/whatsapp";
import type { ReconcileResult } from "@/lib/whatsapp/reconcile";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

// Every WhatsApp number is an agency's own Whapi connection (Task B0); there is
// no house number in server settings. Numbers connect on each agency's page.
export function WhatsappSettings({ numbers, linkedGroupCount }: { numbers: WhatsappNumberRow[]; linkedGroupCount: number }) {
  const [reconciling, startReconcile] = useTransition();
  const [result, setResult] = useState<ReconcileResult | null>(null);

  const handleReconcile = () => {
    startReconcile(async () => {
      const res = await reconcileWhatsappMessages();
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setResult(res.result);
      const failed = res.result.groups.filter((g) => g.error).length;
      const summary =
        res.result.recovered === 0
          ? "No missed messages found"
          : `Recovered ${res.result.recovered} message${res.result.recovered === 1 ? "" : "s"}`;
      if (failed > 0) toast.warning(`${summary}. ${failed} group${failed === 1 ? "" : "s"} failed.`);
      else toast.success(summary);
    });
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MessageCircle className="h-5 w-5" />
            WhatsApp numbers
          </CardTitle>
          <CardDescription>
            Each agency connects its own number on its agency page. Groups on a Full number let the team
            send, pin and make tasks; Read only numbers only carry automatic lead messages.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {numbers.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No agency has connected a WhatsApp number yet.{" "}
              <Link href="/admin/agencies" className="underline underline-offset-2">
                Open Agencies
              </Link>
              .
            </p>
          ) : (
            numbers.map((n) => (
              <Link
                key={n.agencyId}
                href={`/admin/agencies/${n.agencyId}`}
                prefetch={false}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2 text-sm hover:bg-muted/40"
              >
                <span className="font-medium">{n.agencyName}</span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  {n.phone && <span className="tabular-nums">{n.phone}</span>}
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 ring-1 ring-inset",
                      n.mode === "FULL"
                        ? "bg-emerald-500/10 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300"
                        : "bg-muted text-muted-foreground ring-border",
                    )}
                  >
                    {n.mode === "FULL" ? "Full" : "Read only"}
                  </span>
                  {n.status === "BROKEN" && <span className="text-destructive">Broken</span>}
                </span>
              </Link>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <History className="h-5 w-5" />
            Missed messages
          </CardTitle>
          <CardDescription>
            Re-reads recent history of the {linkedGroupCount} linked group{linkedGroupCount === 1 ? "" : "s"} from
            each group&apos;s own number and stores anything the webhook missed.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Button type="button" size="sm" variant="outline" disabled={reconciling} onClick={handleReconcile}>
            {reconciling && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {reconciling ? "Checking..." : "Recover missed messages"}
          </Button>
          {result && (
            <p className="text-xs text-muted-foreground">
              Checked {result.groups.length} group{result.groups.length === 1 ? "" : "s"}, recovered {result.recovered}.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
