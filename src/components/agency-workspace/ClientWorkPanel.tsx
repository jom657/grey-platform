"use client";

// What the agency controls on a client's "This month" page: the Coming up plan, work added by
// hand, and which automatic items (and each social share) stay hidden from the client. This month
// or last month (?workMonth=); the plan is this month only. Plain text only.
import { useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { addWorkItem, deleteWorkItem, saveClientPlan, setWorkItemHidden } from "@/actions/agency-workspace";
import { fmtDay } from "@/components/client-report/format";
import type { WorkDoneItem } from "@/lib/reports/work-done";
import type { WorkKind } from "@prisma/client";

const PREVIEW_NOTE = "Preview is read-only";
const PLAN_MAX = 2000;
const TITLE_MAX = 200;

export type ManualWorkRow = { id: string; doneOn: string; title: string; url: string | null };

const monthName = (month: string, year = true) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });

export function ClientWorkPanel({
  clientAccountId,
  month,
  current = month,
  previous,
  dateRange,
  items,
  more = 0,
  manual,
  plan,
  upcoming = [],
  tasksHref,
  readOnly,
  readOnlyNote = PREVIEW_NOTE,
  scope = "portal",
}: {
  clientAccountId: string;
  /** The month shown: `current` (this month) or `previous` (last month). */
  month: string;
  current?: string;
  previous?: string;
  /** Days the date field allows for `month` (the server checks the same range). */
  dateRange?: { min: string; max: string };
  items: WorkDoneItem[];
  /** Automatic items past the list's cap. */
  more?: number;
  manual: ManualWorkRow[];
  plan: { body: string; updatedAt: string } | null;
  /** Open tasks due in the next 30 days (shown to the client under Coming up). */
  upcoming?: { id: string; title: string; dueDate: string }[];
  /** Where "Open tasks" goes (the client's portal project); no link when unset (the team uses /projects). */
  tasksHref?: string;
  readOnly: boolean;
  readOnlyNote?: string;
  /** Which host calls the actions: "team" on the team console (an admin's preview cookie doesn't apply there). */
  scope?: "portal" | "team";
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, start] = useTransition();
  const [planBody, setPlanBody] = useState(plan?.body ?? "");
  const range = dateRange ?? { min: `${month}-01`, max: new Date().toISOString().slice(0, 10) };
  const [doneOn, setDoneOn] = useState(range.max);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const disabled = readOnly || pending;
  const monthLabel = monthName(month);
  const isCurrent = month === current;
  const when = isCurrent ? "this month" : `in ${monthName(month, false)}`;
  const monthHref = (m: string) => {
    const q = new URLSearchParams(searchParams?.toString() ?? "");
    if (m === current) q.delete("workMonth");
    else q.set("workMonth", m);
    const qs = q.toString();
    return `${pathname}${qs ? `?${qs}` : ""}`;
  };
  const hideButton = (kind: WorkKind, refId: string, hidden: boolean | undefined) => (
    <Button
      variant="outline"
      size="sm"
      onClick={() => run(() => setWorkItemHidden(clientAccountId, kind, refId, !hidden, scope), "Couldn't update the item.")}
      disabled={disabled}
    >
      {hidden ? "Show" : "Hide"}
    </Button>
  );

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
      {/* Stacked on phones (title, then the month switch); side by side from sm up. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <ListChecks className="h-4 w-4 shrink-0 text-muted-foreground" />
          <h2 className="text-lg font-semibold text-foreground">{isCurrent ? "This month's work" : "Last month's work"}</h2>
          <span className="text-sm text-muted-foreground">{monthLabel}</span>
        </div>
        {previous && (
          <nav aria-label="Month" className="flex gap-1 text-sm sm:ml-auto">
            {[
              { m: current, label: "This month" },
              { m: previous, label: "Last month" },
            ].map(({ m, label }) => (
              <Link
                key={m}
                href={monthHref(m)}
                scroll={false}
                aria-current={m === month ? "page" : undefined}
                className={`inline-flex min-h-[44px] items-center rounded-md px-2.5 ${m === month ? "bg-muted font-semibold text-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                {label}
              </Link>
            ))}
          </nav>
        )}
      </div>
      {readOnly && <p className="mt-1 text-xs text-muted-foreground">{readOnlyNote}</p>}

      {isCurrent && (
        <div className="mt-5 space-y-2">
          <h3 className="text-sm font-semibold text-foreground">Coming up</h3>
          <p className="text-sm text-muted-foreground">Shown to your client on their report this month</p>
          {upcoming.length > 0 && (
            <ul className="divide-y divide-border">
              {upcoming.map((t) => (
                <li key={t.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
                  <span className="text-sm text-foreground">{t.title}</span>
                  <span className="tabular-nums text-sm text-muted-foreground">Due {fmtDay(t.dueDate)}</span>
                </li>
              ))}
            </ul>
          )}
          {tasksHref && (
            <Link href={tasksHref} className="inline-flex min-h-[44px] items-center text-sm font-medium text-foreground underline underline-offset-2">
              Open tasks
            </Link>
          )}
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
      )}

      <div className="mt-6 space-y-3">
        <h3 className="text-sm font-semibold text-foreground">Work added by hand</h3>
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr_1fr]">
          <div className="space-y-1.5">
            <Label htmlFor={`work-date-${clientAccountId}`}>Date</Label>
            <Input id={`work-date-${clientAccountId}`} type="date" value={doneOn} min={range.min} max={range.max} onChange={(e) => setDoneOn(e.target.value)} disabled={disabled} />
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
          {manual.length === 0 && <li className="py-3 text-sm text-muted-foreground">Nothing added by hand {when}.</li>}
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
        <h3 className="text-sm font-semibold text-foreground">Automatic items</h3>
        <p className="text-sm text-muted-foreground">Hide anything your client shouldn&apos;t see</p>
        <ul className="divide-y divide-border">
          {items.length === 0 && <li className="py-3 text-sm text-muted-foreground">No automatic items {when}.</li>}
          {items.map((it) => {
            const ref = it.ref;
            return (
              <li key={`${it.ref?.kind}:${it.ref?.refId}:${it.day}:${it.text}`} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <p className={`text-sm ${it.hidden ? "text-muted-foreground line-through" : "text-foreground"}`}>
                    <span className="mr-2 tabular-nums text-muted-foreground">{fmtDay(it.day)}</span>
                    {it.kind === "TASK" && <span className="mr-2 rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">Task</span>}
                    {it.text}
                  </p>
                  {ref && hideButton(ref.kind, ref.refId, it.hidden)}
                </div>
                {it.shares && it.shares.length > 0 && (
                  // A hidden blog post hides its shares too: they stay listed, greyed, so the agency sees what the hide covers.
                  <ul className="mt-2 space-y-1.5 border-l border-border pl-4">
                    {it.shares.map((s) => (
                      <li key={s.refId} className="flex items-center justify-between gap-3">
                        <p className={`text-sm ${it.hidden || s.hidden ? "text-muted-foreground" : "text-foreground"} ${s.hidden ? "line-through" : ""}`}>
                          Shared on {s.channel}
                          {it.hidden && !s.hidden && <span className="ml-2 text-xs">(hidden with the post)</span>}
                        </p>
                        {hideButton("SOCIAL_POST", s.refId, s.hidden)}
                      </li>
                    ))}
                  </ul>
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
