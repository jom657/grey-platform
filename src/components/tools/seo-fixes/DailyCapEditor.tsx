"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { updateSeoAutopilotDailyCap } from "@/actions/seo-fixes";

/* Admin only: how many Autopilot runs (scans + regenerates) may start per PHT day. */
export function DailyCapEditor({ used, cap, onSaved }: { used: number; cap: number; onSaved?: () => void }) {
  const router = useRouter();
  const [value, setValue] = useState(String(cap));
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) setValue(String(cap)); }}>
      <PopoverTrigger asChild>
        <button className="underline decoration-dotted underline-offset-2 hover:text-foreground">
          runs today {used}/{cap}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-2">
        <p className="text-[12.5px] font-semibold">Daily SEO Autopilot limit</p>
        <p className="text-[11.5px] text-muted-foreground">Scans and regenerates per day (PHT). Automations share the Max subscription.</p>
        <div className="flex gap-2">
          <Input type="number" min={1} max={200} value={value} onChange={(e) => setValue(e.target.value)} className="h-8 w-24" aria-label="Daily limit" />
          <Button
            size="sm"
            className="h-8"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              try {
                const r = await updateSeoAutopilotDailyCap(Number(value));
                if (r.ok) {
                  toast.success(r.message);
                  setOpen(false);
                  if (onSaved) onSaved();
                  else router.refresh();
                } else toast.error(r.message);
              } catch {
                toast.error("Couldn't save. Try again.");
              } finally {
                setSaving(false);
              }
            }}
          >
            Save
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
