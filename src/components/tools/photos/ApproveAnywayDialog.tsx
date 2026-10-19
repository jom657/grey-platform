"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { AlertTriangle, Loader2, ShieldCheck } from "lucide-react";
import type { PhotoCandidate } from "@prisma/client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { approvePhotoAnyway, getPhotoOverrideOptions } from "@/actions/photos";
import { imageUrl, issueOf, photoName } from "./photo-shared";

type Options = Awaited<ReturnType<typeof getPhotoOverrideOptions>>;

/**
 * Team override for a rejected photo: pick the service + city, check the copy,
 * then MagnetOS optimizes, geotags, names and publishes it. A photo the AI
 * flagged for a customer detail needs an explicit "I checked" first.
 */
export function ApproveAnywayDialog({
  photo,
  clientId,
  onClose,
  onDone,
}: {
  photo: PhotoCandidate | null;
  clientId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [opts, setOpts] = useState<Options | null>(null);
  const [service, setService] = useState("");
  const [city, setCity] = useState("");
  const [altText, setAltText] = useState("");
  const [caption, setCaption] = useState("");
  const [keywords, setKeywords] = useState("");
  const [checked, setChecked] = useState(false);
  const [saving, startSaving] = useTransition();

  useEffect(() => {
    if (!photo) return;
    let live = true;
    getPhotoOverrideOptions(clientId)
      .then((o) => {
        if (!live) return;
        setOpts(o);
        setService((s) => s || o.services[0] || "");
        setCity((c) => c || o.defaultCity || o.cities[0]?.city || "");
      })
      .catch(() => live && toast.error("Couldn't load this client's services and locations."));
    return () => {
      live = false;
    };
  }, [photo, clientId]);

  const identifying = photo?.rejectReason === "IDENTIFYING";
  const state = opts?.cities.find((c) => c.city === city)?.state ?? "";
  const suggestedAlt = service && city ? `${service} in ${city}, ${state} by ${opts?.businessName ?? ""}`.trim() : "";

  function submit() {
    if (!photo) return;
    startSaving(async () => {
      try {
        const res = await approvePhotoAnyway(photo.id, { service, city, altText: altText || suggestedAlt, caption, keywords });
        if (!res.ok) return void toast.error(res.error);
        if (res.status === "PUBLISHED") toast.success("Approved and published");
        else toast.warning(`Approved, but publishing ended as ${res.status.toLowerCase()}. Check the row and retry.`);
        onDone();
      } catch {
        toast.error("Couldn't approve this photo. Try again.");
      }
    });
  }

  return (
    <Dialog open={!!photo} onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            Approve anyway
          </DialogTitle>
          <DialogDescription>
            The AI rejected this photo. If you approve it, MagnetOS optimizes and geotags it, names it, and publishes it to GBP
            (and the website gallery when WordPress is set up).
          </DialogDescription>
        </DialogHeader>

        {photo && (
          <div className="space-y-4">
            <div className="flex gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={imageUrl(photo, 480)} alt="" className="h-28 w-36 shrink-0 rounded-lg bg-muted object-cover ring-1 ring-border/50" />
              <div className="min-w-0 text-[12.5px]">
                <p className="truncate font-medium" title={photoName(photo)}>
                  {photoName(photo)}
                </p>
                {issueOf(photo) && (
                  <p className={`mt-1 ${identifying ? "text-rose-600 dark:text-rose-300" : "text-muted-foreground"}`}>
                    AI: {issueOf(photo)}
                  </p>
                )}
              </div>
            </div>

            {identifying && (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg bg-rose-500/10 p-3 text-[12.5px] ring-1 ring-inset ring-rose-500/25">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-300" />
                <span className="flex-1">
                  The AI saw a customer detail (house number, plate, face, address or a name). It will be published as is, with no
                  cropping or blurring.
                </span>
                <Checkbox checked={checked} onCheckedChange={(v) => setChecked(v === true)} aria-label="I checked this photo" />
              </label>
            )}

            {!opts ? (
              <div className="flex justify-center py-4">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : opts.blocked ? (
              <p className="rounded-lg bg-amber-500/12 p-3 text-[12.5px] text-amber-700 dark:text-amber-300 ring-1 ring-inset ring-amber-500/25">
                Can&apos;t publish for this client yet: {opts.blocked}
              </p>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label className="text-[12px]">Service</Label>
                    <Select value={service} onValueChange={setService}>
                      <SelectTrigger className="h-9 w-full">
                        <SelectValue placeholder="Choose a service" />
                      </SelectTrigger>
                      <SelectContent>
                        {opts.services.map((s) => (
                          <SelectItem key={s} value={s}>
                            {s}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-[12px]">City</Label>
                    <Select value={city} onValueChange={setCity}>
                      <SelectTrigger className="h-9 w-full">
                        <SelectValue placeholder="Choose a city" />
                      </SelectTrigger>
                      <SelectContent>
                        {opts.cities.map((c) => (
                          <SelectItem key={c.city} value={c.city}>
                            {c.city}, {c.state}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-[12px]">Alt text</Label>
                  <Textarea
                    rows={2}
                    value={altText}
                    placeholder={suggestedAlt || "Describe what the photo shows, the city and the business"}
                    onChange={(e) => setAltText(e.target.value)}
                    className="text-[13px]"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    One sentence describing the photo. Left empty, it uses the suggestion shown.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-[12px]">Caption (optional)</Label>
                  <Textarea rows={2} value={caption} onChange={(e) => setCaption(e.target.value)} className="text-[13px]" />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-[12px]">Keywords (optional)</Label>
                  <Input value={keywords} placeholder="comma separated" onChange={(e) => setKeywords(e.target.value)} className="h-9 text-[13px]" />
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 border-t border-border/60 pt-4">
              <Button variant="ghost" size="sm" className="h-8" onClick={onClose} disabled={saving}>
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-8 gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white"
                disabled={saving || !opts || !!opts.blocked || !service || !city || (identifying && !checked)}
                onClick={submit}
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                {saving ? "Processing…" : "Approve and publish"}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
