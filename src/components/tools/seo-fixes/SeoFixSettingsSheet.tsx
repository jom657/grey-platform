"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { updateSeoFixConfig, type SeoClientRow } from "@/actions/seo-fixes";

/* Admin/manager: switch a client off and set how many new fixes a scan may add. */
export function SeoFixSettingsSheet({
  row,
  onClose,
}: {
  row: Pick<SeoClientRow, "id" | "businessName" | "enabled" | "cap"> | null;
  onClose: (changed: boolean) => void;
}) {
  const [enabled, setEnabled] = useState(row?.enabled ?? true);
  const [cap, setCap] = useState(String(row?.cap ?? 5));
  const [saving, setSaving] = useState(false);
  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose(false)}>
      <SheetContent className="w-full sm:max-w-md">
        {row && (
          <div className="space-y-6">
            <SheetHeader className="text-left">
              <SheetTitle>SEO Autopilot · {row.businessName}</SheetTitle>
              <SheetDescription>The weekly scan runs for every active client unless it&apos;s switched off here.</SheetDescription>
            </SheetHeader>
            <div className="flex items-center justify-between gap-4 rounded-xl p-3 ring-1 ring-inset ring-border/50">
              <div>
                <Label htmlFor="seo-enabled" className="text-[13px]">
                  Weekly scan
                </Label>
                <p className="text-[12px] text-muted-foreground">Scan now still works when this is off.</p>
              </div>
              <Switch id="seo-enabled" checked={enabled} onCheckedChange={setEnabled} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="seo-cap" className="text-[13px]">
                New fixes per scan
              </Label>
              <Input id="seo-cap" type="number" min={1} max={20} value={cap} onChange={(e) => setCap(e.target.value)} className="h-9 w-28" />
              <p className="text-[12px] text-muted-foreground">1 to 20. The weekly scan also pauses while 10 or more fixes are open.</p>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => onClose(false)}>
                Cancel
              </Button>
              <Button
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    const r = await updateSeoFixConfig(row.id, { enabled, cap: Number(cap) || 5 });
                    if (r.ok) {
                      toast.success(r.message);
                      onClose(true);
                    } else toast.error(r.message);
                  } catch {
                    toast.error("Couldn't save. Try again.");
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Save
              </Button>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
