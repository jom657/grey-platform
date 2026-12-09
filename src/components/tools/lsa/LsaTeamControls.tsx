"use client";

// Team-only LSA controls for the /tools/lsa overview header (ADMIN / MANAGER), restored from the old
// all-client LSA page: Reconcile all (live pull from Google for every ready account) and the
// auto-fetch check (is the scheduler firing, plus a button that runs the real sync + reply ticks
// once). Both use the team actions, which keep their own requireAdminOrManager guard.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Activity, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getLsaSchedulerDiagnostics, reconcileAllActiveLsa, runLsaAutoFetchNow } from "@/actions/lsa-automation";

type Diag = Awaited<ReturnType<typeof getLsaSchedulerDiagnostics>>;

export function LsaReconcileAllButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-8 gap-1.5"
      disabled={pending}
      title="Pull every ready account's leads and messages from Google now"
      onClick={() =>
        start(async () => {
          const res = await reconcileAllActiveLsa();
          if ("error" in res) return void toast.error(res.error);
          toast.success(
            `Reconciled ${res.clients} client${res.clients === 1 ? "" : "s"} · ${res.leads} leads` +
              (res.savedRecordings ? ` · ${res.savedRecordings} recording${res.savedRecordings === 1 ? "" : "s"} saved` : "") +
              (res.failed ? ` · ${res.failed} failed` : ""),
          );
          router.refresh();
        })
      }
    >
      <RefreshCw className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} />
      Reconcile all
    </Button>
  );
}

function ago(iso: string | null | undefined, nowIso: string): string {
  if (!iso) return "never";
  const s = Math.round((new Date(nowIso).getTime() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`;
}

export function LsaAutoFetchCheck() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [diag, setDiag] = useState<Diag | null>(null);
  const [pending, start] = useTransition();

  const load = () =>
    getLsaSchedulerDiagnostics()
      .then(setDiag)
      .catch(() => toast.error("Couldn't read the auto-fetch status."));

  function runNow() {
    start(async () => {
      const res = await runLsaAutoFetchNow();
      if ("error" in res) toast.error(res.error);
      else {
        toast.success(`Auto-fetch ran: sync ${res.sync.synced} synced, ${res.sync.failed} failed · reply ${res.reply.ran} sent, ${res.reply.failed} failed`);
        router.refresh();
      }
      await load();
    });
  }

  const tick = (name: string) => {
    const j = diag?.scheduler.jobs[name];
    if (!diag || !j) return "none yet";
    return `${ago(j.lastRunAt, diag.now)}${j.detail ? ` · ${j.detail}` : ""}${j.ok ? "" : " (failed)"}`;
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setDiag(null);
          void load();
        }
      }}
    >
      <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => setOpen(true)}>
        <Activity className="h-3.5 w-3.5" />
        Auto-fetch
      </Button>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Auto-fetch status</DialogTitle>
          <DialogDescription>Whether the scheduled LSA sync and reply runs are firing.</DialogDescription>
        </DialogHeader>
        {diag ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Set up</dt>
            <dd className={diag.configured ? "text-foreground" : "text-destructive"}>
              {diag.configured ? "Yes" : `No, missing: ${diag.missingEnvVars.join(", ")}`}
            </dd>
            <dt className="text-muted-foreground">Scheduler started</dt>
            <dd className="text-foreground">{ago(diag.scheduler.startedAt, diag.now)}</dd>
            <dt className="text-muted-foreground">Last sync run</dt>
            <dd className="text-foreground">{tick("lsa-sync")}</dd>
            <dt className="text-muted-foreground">Last reply run</dt>
            <dd className="text-foreground">{tick("lsa-reply")}</dd>
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">Loading…</p>
        )}
        <div className="flex justify-end">
          <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={pending} onClick={runNow} title="Run the real sync and reply runs once now (not Reconcile)">
            <RefreshCw className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} />
            Run auto-fetch now
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
