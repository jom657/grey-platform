"use client";

// What the agency controls on a client's "This month" page: the Coming up plan, work added by
// hand, and which automatic items stay hidden from the client. Plain text only.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { addWorkItem, deleteWorkItem, saveClientPlan, setWorkItemHidden } from "@/actions/agency-workspace";
import { fmtDay } from "@/components/client-report/format";
import type { WorkDoneItem } from "@/lib/reports/work-done";

const PREVIEW_NOTE = "Preview is read-only";
const PLAN_MAX = 2000;
const TITLE_MAX = 200;

export type ManualWorkRow = { id: string; doneOn: string; title: string; url: string | null };

export function ClientWorkPanel({
  clientAccountId,
  month,
  items,
  more = 0,
  manual,
  plan,
  readOnly,
  readOnlyNote = PREVIEW_NOTE,
  scope = "portal",
}: {
  clientAccountId: string;
  month: string;
  items: WorkDoneItem[];
  /** Automatic items past the list's cap. */
  more?: number;
  manual: ManualWorkRow[];
  plan: { body: string; updatedAt: string } | null;
  readOnly: boolean;
  readOnlyNote?: string;
  /** Which host calls the actions: "team" on the team console (an admin's preview cookie doesn't apply there). */
  scope?: "portal" | "team";
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [planBody, setPlanBody] = useState(plan?.body ?? "");
  const [doneOn, setDoneOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const disabled = readOnly || pending;
  const monthLabel = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

  function run(task: () => Promise<unknown>, fallback: string, done?: () => void) {
    start(async () => {
      try {
        await task();
        done?.();
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : fallback);
      }
    });
  }

  function add() {
    setError(null);
    start(async () => {
      try {
        await addWorkItem(clientAccountId, { doneOn, title, url: url.trim() || undefined }, scope);
        setTitle("");
        setUrl("");
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't add the work.");
      }
    });
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center gap-2.5">
        <ListChecks className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-lg font-semibold text-foreground">This month&apos;s work</h2>
        <span className="text-sm text-muted-foreground">{monthLabel}</span>
      </div>
      {readOnly && <p className="mt-1 text-xs text-muted-foreground">{readOnlyNote}</p>}

      <div className="mt-5 space-y-2">
        <h3 className="text-sm font-semibold text-foreground">Coming up</h3>
        <p className="text-sm text-muted-foreground">Shown to your client on their report this month</p>
        <Textarea
          rows={4}
          maxLength={PLAN_MAX}
          value={planBody}
          onChange={(e) => setPlanBody(e.target.value)}
          disabled={disabled}
          aria-label="Coming up"
          placeholder="What you plan to do next"
        />
        <Button onClick={() => run(() => saveClientPlan(clientAccountId, planBody, scope), "Couldn't save the plan.", () => toast.success("Plan saved"))} disabled={disabled}>
          Save plan
        </Button>
      </div>

      <div className="mt-6 space-y-3">
        <h3 className="text-sm font-semibold text-foreground">Work added by hand</h3>
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr_1fr]">
          <div className="space-y-1.5">
            <Label htmlFor={`work-date-${clientAccountId}`}>Date</Label>
            <Input id={`work-date-${clientAccountId}`} type="date" value={doneOn} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDoneOn(e.target.value)} disabled={disabled} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`work-title-${clientAccountId}`}>What you did</Label>
            <Input id={`work-title-${clientAccountId}`} maxLength={TITLE_MAX} value={title} onChange={(e) => setTitle(e.target.value)} disabled={disabled} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`work-url-${clientAccountId}`}>Link (optional)</Label>
            <Input id={`work-url-${clientAccountId}`} type="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} disabled={disabled} />
          </div>
        </div>
        <Button onClick={add} disabled={disabled || !title.trim() || !doneOn}>
          Add work
        </Button>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <ul className="divide-y divide-border">
          {manual.length === 0 && <li className="py-3 text-sm text-muted-foreground">Nothing added by hand this month.</li>}
          {manual.map((m) => (
            <li key={m.id} className="flex items-start justify-between gap-3 py-3">
              <p className="text-sm text-foreground">
                <span className="mr-2 tabular-nums text-muted-foreground">{fmtDay(m.doneOn)}</span>
                {m.title}
              </p>
              <Button variant="outline" size="sm" onClick={() => run(() => deleteWorkItem(m.id, scope), "Couldn't delete the work.")} disabled={disabled}>
                Delete
              </Button>
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-6 space-y-2">
        <h3 className="text-sm font-semibold text-foreground">This month&apos;s automatic items</h3>
        <p className="text-sm text-muted-foreground">Hide anything your client shouldn&apos;t see</p>
        <ul className="divide-y divide-border">
          {items.length === 0 && <li className="py-3 text-sm text-muted-foreground">No automatic items yet this month.</li>}
          {items.map((it) => {
            const ref = it.ref;
            return (
              <li key={`${it.ref?.kind}:${it.ref?.refId}:${it.day}:${it.text}`} className="flex items-start justify-between gap-3 py-3">
                <p className={`text-sm ${it.hidden ? "text-muted-foreground line-through" : "text-foreground"}`}>
                  <span className="mr-2 tabular-nums text-muted-foreground">{fmtDay(it.day)}</span>
                  {it.text}
                </p>
                {ref && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => run(() => setWorkItemHidden(clientAccountId, ref.kind, ref.refId, !it.hidden, scope), "Couldn't update the item.")}
                    disabled={disabled}
                  >
                    {it.hidden ? "Show" : "Hide"}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        {more > 0 && <p className="text-sm text-muted-foreground">{more} more not shown</p>}
      </div>
    </section>
  );
}
