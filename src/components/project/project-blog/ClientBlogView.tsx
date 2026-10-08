"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { format } from "date-fns";
import { Check, ChevronDown, Loader2, MessageSquareText, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import type { ClientDraft, ClientKeywordList } from "@/actions/blog-tracker";
import type { ClientTrackerRow } from "@/lib/blog/tracker";
import { clientDecideBlogPost, clientApproveKeywords, clientRejectKeywords } from "@/actions/blog-client";
import { ClientTrackerTable } from "@/components/tools/content/TrackerTable";
import { ARTICLE, Chip, TONE } from "@/components/tools/content/shared";
import { DesignedPreview } from "@/components/tools/content/DesignedPreview";

type Result = { ok: true; message?: string } | { ok: false; error: string };

function SectionTitle({ title, hint }: { title: string; hint: string }) {
  return (
    <div>
      <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
      <p className="mt-0.5 text-[12.5px] text-muted-foreground">{hint}</p>
    </div>
  );
}

const DRAFT_CHIP: Record<ClientDraft["status"], { label: string; cls: string }> = {
  CLIENT_REVIEW: { label: "Needs your approval", cls: TONE.AMBER },
  APPROVED: { label: "Approved", cls: TONE.EMERALD },
  CHANGES_REQUESTED: { label: "Changes requested", cls: TONE.ROSE },
};

function DraftCard({
  projectId,
  draft,
  canPostNow,
  onDone,
}: {
  projectId: string;
  draft: ClientDraft;
  canPostNow: boolean;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(draft.status === "CLIENT_REVIEW");
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [busy, start] = useTransition();

  const act = (fn: () => Promise<Result>) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message ?? "Done");
      setAsking(false);
      setNote("");
      onDone();
    });

  const decidable = draft.status === "CLIENT_REVIEW" || draft.status === "APPROVED";

  return (
    <article className="overflow-hidden rounded-2xl border border-border/60 bg-card">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
        <p className="min-w-0 flex-1 text-[14px] font-semibold">{draft.title}</p>
        <Chip className={DRAFT_CHIP[draft.status].cls}>{DRAFT_CHIP[draft.status].label}</Chip>
        {draft.sharedWithClientAt && (
          <span className="text-[12px] text-muted-foreground">Shared {format(new Date(draft.sharedWithClientAt), "MMM d")}</span>
        )}
      </header>
      <p className="px-4 pb-3 text-[12.5px] text-muted-foreground">{draft.metaDescription}</p>

      {draft.status === "CHANGES_REQUESTED" && draft.clientFeedback && (
        <p className="mx-4 mb-3 rounded-lg bg-rose-500/8 px-3 py-2 text-[12.5px] text-rose-700 ring-1 ring-inset ring-rose-500/20 dark:text-rose-300">
          You asked: {draft.clientFeedback}. We&apos;ll share it again once it&apos;s updated.
        </p>
      )}

      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-1.5 border-t border-border/60 px-4 py-2 text-left text-[12.5px] font-medium text-primary hover:bg-muted/30"
      >
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
        {open ? "Hide the post" : "Read the post"}
      </button>
      {open && (
        <div className="max-h-[60vh] overflow-y-auto border-t border-border/60 px-5 py-4">
          {draft.designed ? (
            <DesignedPreview html={draft.html} />
          ) : (
            <article className={ARTICLE} dangerouslySetInnerHTML={{ __html: draft.html }} />
          )}
        </div>
      )}

      {decidable && (
        <footer className="space-y-2.5 border-t border-border/60 bg-card/60 px-4 py-3">
          {asking ? (
            <>
              <Textarea
                rows={3}
                autoFocus
                placeholder="What would you like us to change?"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => setAsking(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={busy || !note.trim()}
                  className="gap-1.5"
                  onClick={() => act(() => clientDecideBlogPost(projectId, draft.id, "CHANGES", note))}
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MessageSquareText className="h-3.5 w-3.5" />}
                  Send to our team
                </Button>
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {draft.status === "APPROVED" && (
                <p className="mr-auto text-[12px] text-muted-foreground">Approved. We&apos;ll publish it on your website.</p>
              )}
              <Button variant="outline" size="sm" disabled={busy} className="gap-1.5" onClick={() => setAsking(true)}>
                <MessageSquareText className="h-3.5 w-3.5" />
                Request changes
              </Button>
              {draft.status === "CLIENT_REVIEW" && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  className="gap-1.5"
                  onClick={() => act(() => clientDecideBlogPost(projectId, draft.id, "APPROVE"))}
                >
                  <Check className="h-3.5 w-3.5" />
                  Approve
                </Button>
              )}
              {canPostNow && (
                <Button
                  size="sm"
                  disabled={busy}
                  className="gap-1.5"
                  onClick={() => act(() => clientDecideBlogPost(projectId, draft.id, "POST_NOW"))}
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  Post now
                </Button>
              )}
            </div>
          )}
        </footer>
      )}
    </article>
  );
}

function KeywordListCard({ projectId, list, onDone }: { projectId: string; list: ClientKeywordList; onDone: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set(list.keywords.map((k) => k.keyword)));
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, start] = useTransition();

  const act = (fn: () => Promise<Result>) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message ?? "Done");
      onDone();
    });

  const toggle = (k: string, on: boolean) =>
    setPicked((s) => {
      const n = new Set(s);
      if (on) n.add(k);
      else n.delete(k);
      return n;
    });

  return (
    <section className="overflow-hidden rounded-2xl border border-border/60 bg-card">
      <ul className="divide-y divide-border/50">
        {list.keywords.map((k) => (
          <li key={k.keyword}>
            <label className="flex cursor-pointer items-start gap-3 px-4 py-2.5 hover:bg-muted/30">
              <Checkbox
                className="mt-0.5"
                checked={picked.has(k.keyword)}
                onCheckedChange={(v) => toggle(k.keyword, v === true)}
                aria-label={`Approve ${k.workingTitle}`}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">{k.workingTitle}</span>
                <span className="block text-[11.5px] text-muted-foreground">
                  {k.keyword}
                  {k.angle ? ` · ${k.angle}` : ""}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <footer className="space-y-2.5 border-t border-border/60 bg-card/60 px-4 py-3">
        {rejecting && (
          <Textarea
            rows={2}
            autoFocus
            placeholder="What topics would you rather see? (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {rejecting ? (
            <>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => setRejecting(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={busy}
                className="gap-1.5"
                onClick={() => act(() => clientRejectKeywords(projectId, list.id, note))}
              >
                <X className="h-3.5 w-3.5" />
                Not these topics
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => setRejecting(true)}>
                Not these topics
              </Button>
              <Button
                size="sm"
                disabled={busy || picked.size === 0}
                className="gap-1.5"
                onClick={() => act(() => clientApproveKeywords(projectId, list.id, [...picked]))}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                Approve {picked.size}
              </Button>
            </>
          )}
        </div>
      </footer>
    </section>
  );
}

/** Project → Blog for CLIENT users: approve shared drafts and topic ideas, see the blog plan. Never runs the agent. */
export function ClientBlogView({
  projectId,
  rows,
  drafts,
  keywordLists,
  canPostNow,
  onChanged,
}: {
  projectId: string;
  rows: ClientTrackerRow[];
  drafts: ClientDraft[];
  keywordLists: ClientKeywordList[];
  canPostNow: boolean;
  onChanged: () => void;
}) {
  return (
    <div className="space-y-8 px-3 py-5 md:px-6 md:py-6">
      {drafts.length > 0 && (
        <section className="space-y-3">
          <SectionTitle
            title="Blog posts for your review"
            hint="Read each post, then approve it, post it to your website now, or tell us what to change."
          />
          {drafts.map((d) => (
            <DraftCard key={d.id} projectId={projectId} draft={d} canPostNow={canPostNow} onDone={onChanged} />
          ))}
        </section>
      )}

      {keywordLists.length > 0 && (
        <section className="space-y-3">
          <SectionTitle
            title="Topic ideas to approve"
            hint="Keywords we researched for your blog. Untick any you don't want, then approve the rest."
          />
          {keywordLists.map((l) => (
            <KeywordListCard key={l.id} projectId={projectId} list={l} onDone={onChanged} />
          ))}
        </section>
      )}

      <section className="space-y-3">
        <SectionTitle title="Your blog plan" hint="Planned, in progress and published articles for your website." />
        <ClientTrackerTable rows={rows} />
      </section>
    </div>
  );
}
