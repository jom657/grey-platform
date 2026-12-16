"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, ListChecks } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { setIntakeCommonFields } from "@/actions/intake";
import { SectionHeader } from "./SectionHeader";

export interface CommonFieldRow {
  key: string;
  label: string;
  /** Ticked and cannot be changed. */
  locked: boolean;
  checked: boolean;
}

/**
 * The team's common start-form questions. `rows` arrive in display order: ticked rows in the
 * stored order, then unticked candidates in catalog order. Moving a row up or down changes the
 * order the ticked ones appear in on every agency's form. setIntakeCommonFields checks the role.
 */
export function IntakeCommonFieldsCard({ rows: initial }: { rows: CommonFieldRow[] }) {
  const router = useRouter();
  const [rows, setRows] = useState(initial);
  const [pending, start] = useTransition();

  function toggle(key: string, checked: boolean) {
    setRows((r) => r.map((x) => (x.key === key && !x.locked ? { ...x, checked } : x)));
  }
  function move(i: number, d: -1 | 1) {
    setRows((r) => {
      const j = i + d;
      if (j < 0 || j >= r.length) return r;
      const next = [...r];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }
  function save() {
    start(async () => {
      try {
        const res = await setIntakeCommonFields(rows.filter((x) => x.checked).map((x) => x.key));
        if (!res.ok) {
          toast.error(res.error === "Forbidden" ? "Only admins and managers can change this." : res.error);
          return;
        }
        toast.success("Common questions saved.");
        router.refresh();
      } catch {
        toast.error("Something went wrong. Please try again.");
      }
    });
  }

  return (
    <Card className="overflow-hidden p-0">
      <SectionHeader
        icon={ListChecks}
        title="Start form: common questions"
        subtitle="Every agency's client form asks these. Agencies can hide the optional ones and add their own."
        action={
          <Button size="sm" onClick={save} disabled={pending}>
            {pending ? "Saving..." : "Save"}
          </Button>
        }
      />
      <ul className="divide-y divide-border/50">
        {rows.map((row, i) => (
          <li key={row.key} className="flex items-center gap-3 px-5 py-2.5">
            <Checkbox
              id={`common-${row.key}`}
              checked={row.checked}
              disabled={row.locked || pending}
              onCheckedChange={(v) => toggle(row.key, v === true)}
            />
            <label htmlFor={`common-${row.key}`} className="min-w-0 flex-1 truncate text-sm text-foreground">
              {row.label}
              {row.locked && <span className="ml-2 text-xs text-muted-foreground">Always asked</span>}
            </label>
            <div className="flex shrink-0 gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label={`Move ${row.label} up`}
                disabled={pending || i === 0}
                onClick={() => move(i, -1)}
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label={`Move ${row.label} down`}
                disabled={pending || i === rows.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
