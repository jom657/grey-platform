"use client";

// One client's Content settings for an agency user (host "portal"). A smaller sheet than the team's
// BlogSettingsSheet: that one carries team-only parts (cadence, Make due now, design detection, the
// YouTube / Facebook / other account connections and the WordPress test, all on team actions), so the
// portal gets its own sheet over the portal actions and reuses nothing that calls a team action.
// Cadence shows read-only. The WordPress app password is write-only: "Saved" when one is stored.
import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { ChevronDown, ChevronUp, Loader2, Pause, Play, Plus, Trash2 } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  addPortalBlogTopic,
  deletePortalBlogTopic,
  getPortalBlogSettings,
  listPortalKeywordResearch,
  movePortalBlogTopic,
  savePortalBlogSettings,
  setPortalBlogTopicParked,
} from "@/actions/portal-tools/content";
import { KeywordsView } from "@/components/tools/content/KeywordsView";
import type { KeywordRunView, PortalBlogSettings } from "@/components/tools/content/content-actions";
import { portalErrorText } from "@/lib/tool-pages/types";
import { portalKeywordHistoryActions } from "./portal-content-actions";

const CADENCE: Record<string, string> = {
  MONTHLY: "Monthly",
  BIWEEKLY: "Every 2 weeks",
  WEEKLY: "Weekly",
  TWICE_WEEKLY: "Twice weekly (Mon + Thu)",
};

type Done = { ok: boolean; error?: string };

function dueText(iso: string | null): string {
  if (!iso || new Date(iso).getTime() <= Date.now()) return "now (next scheduled run)";
  return new Date(iso).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
}

export function ContentClientSheet({
  clientAccountId,
  clientName,
  readOnly,
  onOpenChange,
  onSaved,
}: {
  clientAccountId: string;
  clientName: string;
  readOnly: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [s, setS] = useState<PortalBlogSettings | null | undefined>(undefined);
  const [wp, setWp] = useState({ url: "", user: "", password: "" });
  const [areasText, setAreasText] = useState("");
  const [topic, setTopic] = useState({ topic: "", keyword: "" });
  const [runs, setRuns] = useState<KeywordRunView[] | null>(null);
  const [saving, startSaving] = useTransition();
  const [busy, startBusy] = useTransition();

  const apply = useCallback((r: PortalBlogSettings | null) => {
    setS(r);
    if (r) {
      setWp({ url: r.wpSiteUrl ?? "", user: r.wpUsername ?? "", password: "" });
      setAreasText(r.localAreas.join("\n"));
    }
  }, []);
  const load = useCallback(async () => apply(await getPortalBlogSettings(clientAccountId)), [apply, clientAccountId]);

  useEffect(() => {
    getPortalBlogSettings(clientAccountId).then(apply, () => setS(null));
  }, [clientAccountId, apply]);

  function save() {
    if (!s) return;
    startSaving(async () => {
      try {
        const res = await savePortalBlogSettings(clientAccountId, {
          autoPublish: s.autoPublish,
          approveTopicsFirst: s.approveTopicsFirst,
          deliverToDrive: s.deliverToDrive,
          wpSiteUrl: wp.url.trim() || null,
          wpUsername: wp.user.trim() || null,
          ...(wp.password ? { wpAppPassword: wp.password } : {}),
          location: s.location?.trim() || null,
          youtubeChannel: s.youtubeChannel?.trim() || null,
          localAreas: areasText.split("\n"),
        });
        if (!res.ok) return void toast.error(res.error);
        toast.success("Settings saved");
        await load();
        onSaved();
      } catch {
        toast.error(portalErrorText("other"));
      }
    });
  }

  const run = (fn: () => Promise<Done>, success?: string) =>
    startBusy(async () => {
      try {
        const r = await fn();
        if (!r.ok) toast.error(r.error ?? portalErrorText("other"));
        else if (success) toast.success(success);
      } catch {
        toast.error(portalErrorText("other"));
      }
      await load();
    });

  const addTopic = () =>
    run(async () => {
      const r = await addPortalBlogTopic(clientAccountId, { topic: topic.topic, keyword: topic.keyword || undefined });
      if (r.ok) setTopic({ topic: "", keyword: "" });
      return r;
    }, "Topic added");

  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Content settings</SheetTitle>
          <SheetDescription>{clientName}</SheetDescription>
        </SheetHeader>

        {s === undefined ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : s === null ? (
          <p className="px-4 text-sm text-muted-foreground">This client isn&apos;t available.</p>
        ) : (
          <div className="space-y-7 px-4 pb-6">
            {!s.scheduled && (
              <p className="rounded-lg bg-muted px-3 py-2 text-[12px] text-muted-foreground">
                Not on a schedule yet. Ask your account manager to add this client.
              </p>
            )}

            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground">Schedule</h3>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
                <dt className="text-muted-foreground">How often</dt>
                <dd className="text-foreground">{CADENCE[s.cadence] ?? s.cadence}</dd>
                <dt className="text-muted-foreground">Next post due</dt>
                <dd className="text-foreground">{dueText(s.nextDueAt)}</dd>
              </dl>
              <p className="text-[12px] text-muted-foreground">Your account manager sets how often posts are written.</p>
            </section>

            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">Publishing</h3>
              <label className="flex items-center justify-between gap-4 text-[13px] text-foreground">
                <span>
                  Publish without review
                  <span className="block text-[12px] text-muted-foreground">Off: each draft waits for you in To review.</span>
                </span>
                <Switch checked={s.autoPublish} disabled={readOnly} onCheckedChange={(v) => setS({ ...s, autoPublish: v })} />
              </label>
              <label className="flex items-center justify-between gap-4 text-[13px] text-foreground">
                <span>
                  Choose ideas before writing
                  <span className="block text-[12px] text-muted-foreground">When nothing is queued, new ideas wait for you to choose.</span>
                </span>
                <Switch checked={s.approveTopicsFirst} disabled={readOnly} onCheckedChange={(v) => setS({ ...s, approveTopicsFirst: v })} />
              </label>
              <label className="flex items-center justify-between gap-4 text-[13px] text-foreground">
                <span>
                  Also save each post to the client&apos;s Drive
                  <span className="block text-[12px] text-muted-foreground">Always on when no WordPress login is saved.</span>
                </span>
                <Switch checked={s.deliverToDrive} disabled={readOnly} onCheckedChange={(v) => setS({ ...s, deliverToDrive: v })} />
              </label>
            </section>

            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">WordPress</h3>
              <div className="space-y-1.5">
                <Label htmlFor="cs-wp-url">Site address</Label>
                <Input id="cs-wp-url" placeholder="https://example.com" value={wp.url} disabled={readOnly} onChange={(e) => setWp({ ...wp, url: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cs-wp-user">Username</Label>
                <Input id="cs-wp-user" value={wp.user} disabled={readOnly} onChange={(e) => setWp({ ...wp, user: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cs-wp-pass">
                  App password {s.hasWpPassword && <span className="font-normal text-muted-foreground">(Saved)</span>}
                </Label>
                <Input
                  id="cs-wp-pass"
                  type="password"
                  autoComplete="new-password"
                  placeholder={s.hasWpPassword ? "Saved. Type a new one to replace it" : "xxxx xxxx xxxx xxxx"}
                  value={wp.password}
                  disabled={readOnly}
                  onChange={(e) => setWp({ ...wp, password: e.target.value })}
                />
              </div>
            </section>

            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">Local posts and research</h3>
              <div className="space-y-1.5">
                <Label htmlFor="cs-areas">Local post areas</Label>
                <Textarea
                  id="cs-areas"
                  rows={3}
                  placeholder="One town or neighborhood per line. Empty uses the client's service area."
                  value={areasText}
                  disabled={readOnly}
                  onChange={(e) => setAreasText(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cs-location">Search location</Label>
                <Input
                  id="cs-location"
                  placeholder="Tampa,Florida,United States"
                  value={s.location ?? ""}
                  disabled={readOnly}
                  onChange={(e) => setS({ ...s, location: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cs-youtube">YouTube channel</Label>
                <Input
                  id="cs-youtube"
                  placeholder="https://youtube.com/@handle"
                  value={s.youtubeChannel ?? ""}
                  disabled={readOnly}
                  onChange={(e) => setS({ ...s, youtubeChannel: e.target.value })}
                />
              </div>
            </section>

            {!readOnly && (
              <div className="flex justify-end">
                <Button disabled={saving} onClick={save} className="gap-1.5">
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  Save settings
                </Button>
              </div>
            )}

            <section className="space-y-3 border-t border-border pt-5">
              <h3 className="text-sm font-semibold text-foreground">Topic queue</h3>
              <p className="text-[12px] text-muted-foreground">The next post is written about the first topic.</p>
              {s.topics.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">Nothing queued.</p>
              ) : (
                <ol className="divide-y divide-border rounded-lg border border-border">
                  {s.topics.map((t, i) => (
                    <li key={t.id} className="flex items-center gap-2 px-3 py-2 text-[13px]">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-foreground">{t.topic}</span>
                        {t.keyword && <span className="block truncate text-[12px] text-muted-foreground">{t.keyword}</span>}
                      </span>
                      {!readOnly && (
                        <span className="flex shrink-0 items-center gap-0.5">
                          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Move up" disabled={busy || i === 0} onClick={() => run(() => movePortalBlogTopic(t.id, "up"))}>
                            <ChevronUp className="h-4 w-4" />
                          </Button>
                          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Move down" disabled={busy || i === s.topics.length - 1} onClick={() => run(() => movePortalBlogTopic(t.id, "down"))}>
                            <ChevronDown className="h-4 w-4" />
                          </Button>
                          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Keep for later" disabled={busy} onClick={() => run(() => setPortalBlogTopicParked(t.id, true))}>
                            <Pause className="h-4 w-4" />
                          </Button>
                          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Remove" disabled={busy} onClick={() => run(() => deletePortalBlogTopic(t.id), "Topic removed")}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              )}
              {!readOnly && (
                <div className="space-y-2 rounded-lg border border-border p-3">
                  <Input placeholder="Topic" value={topic.topic} onChange={(e) => setTopic({ ...topic, topic: e.target.value })} />
                  <Input placeholder="Keyword (optional)" value={topic.keyword} onChange={(e) => setTopic({ ...topic, keyword: e.target.value })} />
                  <div className="flex justify-end">
                    <Button size="sm" variant="outline" className="gap-1" disabled={busy || !topic.topic.trim()} onClick={addTopic}>
                      <Plus className="h-3.5 w-3.5" /> Add topic
                    </Button>
                  </div>
                </div>
              )}
              {s.parked.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[12px] font-medium text-muted-foreground">Kept for later</p>
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {s.parked.map((t) => (
                      <li key={t.id} className="flex items-center gap-2 px-3 py-2 text-[13px]">
                        <span className="min-w-0 flex-1 truncate text-foreground">{t.topic}</span>
                        {!readOnly && (
                          <span className="flex shrink-0 items-center gap-0.5">
                            <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Back to the queue" disabled={busy} onClick={() => run(() => setPortalBlogTopicParked(t.id, false))}>
                              <Play className="h-4 w-4" />
                            </Button>
                            <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Remove" disabled={busy} onClick={() => run(() => deletePortalBlogTopic(t.id), "Topic removed")}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            <section className="space-y-3 border-t border-border pt-5">
              <h3 className="text-sm font-semibold text-foreground">Earlier keyword lists</h3>
              {runs === null ? (
                <Button size="sm" variant="outline" onClick={() => listPortalKeywordResearch(clientAccountId).then(setRuns, () => setRuns([]))}>
                  Show keyword lists
                </Button>
              ) : (
                <KeywordsView initialRuns={runs} actions={portalKeywordHistoryActions(clientAccountId)} readOnly={readOnly} />
              )}
            </section>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
