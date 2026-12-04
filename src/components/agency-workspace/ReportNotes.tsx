"use client";

// Monthly update notes for a client's report. Plain text only: bodies render as text nodes.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MessageSquareText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { addReportNote, deleteReportNote } from "@/actions/agency-workspace";

export type ReportNoteRow = { id: string; month: string; body: string; createdAt: string };

const PREVIEW_NOTE = "Preview is read-only";
const NOTE_MAX = 5000;

function lastMonths(count: number, from = new Date()): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() - i, 1));
    out.push({
      value: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`,
      label: d.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
    });
  }
  return out;
}

export function ReportNotes({
  clientAccountId,
  notes,
  readOnly,
  readOnlyNote = PREVIEW_NOTE,
  scope = "portal",
}: {
  clientAccountId: string;
  notes: ReportNoteRow[];
  readOnly: boolean;
  readOnlyNote?: string;
  /** Which host calls the actions: "team" on the team console (an admin's preview cookie doesn't apply there). */
  scope?: "portal" | "team";
}) {
  const router = useRouter();
  const months = useMemo(() => lastMonths(12), []);
  const [month, setMonth] = useState(months[0].value);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const shown = notes.filter((n) => n.month === month);

  function add() {
    setError(null);
    start(async () => {
      try {
        await addReportNote(clientAccountId, month, body, scope);
        setBody("");
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't add the update.");
      }
    });
  }

  function remove(id: string) {
    start(async () => {
      try {
        await deleteReportNote(id, scope);
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Couldn't delete the update.");
      }
    });
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center gap-2.5">
        <MessageSquareText className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-lg font-semibold text-foreground">Monthly updates</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">Notes that appear on the client&apos;s report for the month you pick.</p>

      <div className="mt-4 space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor={`note-month-${clientAccountId}`}>Month</Label>
          <select
            id={`note-month-${clientAccountId}`}
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
          >
            {months.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`note-body-${clientAccountId}`}>Update</Label>
          <Textarea id={`note-body-${clientAccountId}`} rows={4} maxLength={NOTE_MAX} value={body} onChange={(e) => setBody(e.target.value)} disabled={readOnly || pending} placeholder="What happened this month" />
        </div>
        <div className="flex items-center gap-3">
          <Button onClick={add} disabled={readOnly || pending || !body.trim()}>
            Add update
          </Button>
          {readOnly && <span className="text-xs text-muted-foreground">{readOnlyNote}</span>}
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>

      <ul className="mt-5 divide-y divide-border">
        {shown.length === 0 && <li className="py-3 text-sm text-muted-foreground">No updates for this month.</li>}
        {shown.map((n) => (
          <li key={n.id} className="flex items-start justify-between gap-3 py-3">
            <p className="whitespace-pre-wrap text-sm text-foreground">{n.body}</p>
            <Button variant="outline" size="sm" onClick={() => remove(n.id)} disabled={readOnly || pending} title={readOnly ? readOnlyNote : undefined}>
              Delete
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
