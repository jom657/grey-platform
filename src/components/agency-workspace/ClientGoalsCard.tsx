"use client";

// A client's goal, strategy and roadmap, written by the agency or our team and shown on the
// client's report. Plain text only.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { saveClientGoals } from "@/actions/agency-workspace";
import type { GoalFields } from "@/lib/reports/goals";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";

const GOAL_MAX = 200;
const TEXT_MAX = 4000;

const AREAS = [
  { key: "strategy", label: "How we'll get there", placeholder: "The approach in a few sentences" },
  { key: "roadmap90", label: "First 90 days", placeholder: "Foundations: audit, fixes, first content" },
  { key: "roadmap3to6", label: "Months 3 to 6", placeholder: "Build: content, links, reviews" },
  { key: "roadmap7to9", label: "Months 7 to 9", placeholder: "Grow: expand to more services and areas" },
  { key: "roadmap12", label: "Month 12 and on", placeholder: "Keep the lead: defend and extend rankings" },
] as const;

export function ClientGoalsCard({
  clientAccountId,
  goals,
  defaultStartedOn,
  readOnly,
  readOnlyNote = TEAM_READ_ONLY,
  scope = "portal",
}: {
  clientAccountId: string;
  goals: GoalFields | null;
  defaultStartedOn: string;
  readOnly: boolean;
  readOnlyNote?: string;
  /** Which host calls the action: "team" on the team console. */
  scope?: "portal" | "team";
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [goal, setGoal] = useState(goals?.goal ?? "");
  const [text, setText] = useState<Record<(typeof AREAS)[number]["key"], string>>({
    strategy: goals?.strategy ?? "",
    roadmap90: goals?.roadmap90 ?? "",
    roadmap3to6: goals?.roadmap3to6 ?? "",
    roadmap7to9: goals?.roadmap7to9 ?? "",
    roadmap12: goals?.roadmap12 ?? "",
  });
  const [startedOn, setStartedOn] = useState(goals?.startedOn ?? defaultStartedOn);
  const disabled = readOnly || pending;
  const id = (k: string) => `goals-${k}-${clientAccountId}`;

  function save() {
    start(async () => {
      try {
        const res = await saveClientGoals(clientAccountId, { goal, ...text, startedOn }, scope);
        if (res.ok) {
          toast.success("Goals saved");
          router.refresh();
        } else toast.error(res.error);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Couldn't save the goals.");
      }
    });
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center gap-2.5">
        <Target className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-lg font-semibold text-foreground">Goals and strategy</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">Your client sees this on their report.</p>
      {readOnly && <p className="mt-1 text-xs text-muted-foreground">{readOnlyNote}</p>}

      <div className="mt-5 space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor={id("goal")}>Goal</Label>
          <Input id={id("goal")} maxLength={GOAL_MAX} value={goal} onChange={(e) => setGoal(e.target.value)} disabled={disabled} placeholder="What the client wants, in one line" />
        </div>
        {AREAS.map((a) => (
          <div key={a.key} className="space-y-1.5">
            <Label htmlFor={id(a.key)}>{a.label}</Label>
            <Textarea
              id={id(a.key)}
              rows={3}
              maxLength={TEXT_MAX}
              value={text[a.key]}
              onChange={(e) => setText((t) => ({ ...t, [a.key]: e.target.value }))}
              disabled={disabled}
              placeholder={a.placeholder}
            />
          </div>
        ))}
        <div className="max-w-[10rem] space-y-1.5">
          <Label htmlFor={id("started")}>Plan started on</Label>
          <Input id={id("started")} type="date" value={startedOn} onChange={(e) => setStartedOn(e.target.value)} disabled={disabled} />
        </div>
        <Button onClick={save} disabled={disabled}>
          Save goals
        </Button>
      </div>
    </section>
  );
}
