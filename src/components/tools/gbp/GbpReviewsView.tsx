"use client";

import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Star, Search, Sparkles, Send, Trash2, Pencil, MessageSquare, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  listGbpReviews,
  draftGbpReply,
  postGbpReply,
  deleteGbpReply,
} from "@/actions/gbp";
import type { GbpLocation, GbpReview } from "@/lib/gbp/types";

function StarRow({ n }: { n: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${n} star${n === 1 ? "" : "s"}`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          className={`h-3.5 w-3.5 ${
            i <= n ? "fill-amber-400 text-amber-400" : "text-muted-foreground/30"
          }`}
        />
      ))}
    </span>
  );
}

function fmtDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function GbpReviewsView({ initialLocations }: { initialLocations: GbpLocation[] }) {
  const [locQuery, setLocQuery] = useState("");
  const [selected, setSelected] = useState<GbpLocation | null>(null);
  const [reviews, setReviews] = useState<GbpReview[]>([]);
  const [needsReplyOnly, setNeedsReplyOnly] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [openEditor, setOpenEditor] = useState<Record<string, boolean>>({});
  const [loading, startLoading] = useTransition();
  const [busy, startBusy] = useTransition();

  const filteredLocations = useMemo(() => {
    const q = locQuery.trim().toLowerCase();
    if (!q) return initialLocations;
    return initialLocations.filter(
      (l) => l.title.toLowerCase().includes(q) || (l.address ?? "").toLowerCase().includes(q)
    );
  }, [initialLocations, locQuery]);

  const shownReviews = useMemo(
    () => (needsReplyOnly ? reviews.filter((r) => !r.reply) : reviews),
    [reviews, needsReplyOnly]
  );

  function openLocation(loc: GbpLocation) {
    setSelected(loc);
    setReviews([]);
    setDrafts({});
    setOpenEditor({});
    startLoading(async () => {
      const rows = await listGbpReviews(loc.name);
      setReviews(rows);
    });
  }

  function reloadReviews() {
    if (!selected) return;
    startLoading(async () => {
      const rows = await listGbpReviews(selected.name);
      setReviews(rows);
    });
  }

  function draft(review: GbpReview) {
    if (!selected) return;
    startBusy(async () => {
      const res = await draftGbpReply(selected.name, review.reviewId);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      setDrafts((d) => ({ ...d, [review.reviewId]: res.text }));
      setOpenEditor((e) => ({ ...e, [review.reviewId]: true }));
    });
  }

  function post(review: GbpReview) {
    if (!selected) return;
    const text = drafts[review.reviewId] ?? "";
    startBusy(async () => {
      const res = await postGbpReply(selected.name, review.reviewId, text);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success("Reply posted to Google");
      setOpenEditor((e) => ({ ...e, [review.reviewId]: false }));
      reloadReviews();
    });
  }

  function removeReply(review: GbpReview) {
    if (!selected) return;
    startBusy(async () => {
      const res = await deleteGbpReply(selected.name, review.reviewId);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success("Reply deleted");
      reloadReviews();
    });
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
      {/* Location list */}
      <aside className="rounded-2xl border border-border/60 bg-card/40 overflow-hidden self-start">
        <div className="p-3 border-b border-border/40">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={locQuery}
              onChange={(e) => setLocQuery(e.target.value)}
              placeholder="Search locations…"
              className="pl-8 h-9 text-[13px]"
            />
          </div>
        </div>
        <div className="max-h-[70vh] overflow-y-auto">
          {filteredLocations.length === 0 ? (
            <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">No locations.</p>
          ) : (
            filteredLocations.map((loc) => (
              <button
                key={loc.name}
                onClick={() => openLocation(loc)}
                className={`w-full text-left px-4 py-3 border-b border-border/30 transition-colors hover:bg-muted/50 ${
                  selected?.name === loc.name ? "bg-muted/70" : ""
                }`}
              >
                <p className="text-[13px] font-medium truncate">{loc.title}</p>
                {loc.address && (
                  <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground truncate">
                    <MapPin className="h-3 w-3 shrink-0" />
                    {loc.address}
                  </p>
                )}
              </button>
            ))
          )}
        </div>
      </aside>

      {/* Reviews */}
      <section className="min-w-0">
        {!selected ? (
          <div className="rounded-2xl border border-dashed border-border/60 px-6 py-16 text-center">
            <MessageSquare className="mx-auto h-6 w-6 text-muted-foreground/40" />
            <p className="mt-2 text-[13px] text-muted-foreground">Pick a location to see its reviews.</p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[15px] font-semibold tracking-tight truncate">{selected.title}</h2>
              <label className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground shrink-0">
                <input
                  type="checkbox"
                  checked={needsReplyOnly}
                  onChange={(e) => setNeedsReplyOnly(e.target.checked)}
                  className="accent-emerald-500"
                />
                Needs reply only
              </label>
            </div>

            {loading ? (
              <p className="text-[12.5px] text-muted-foreground px-1 py-8 text-center">Loading reviews…</p>
            ) : shownReviews.length === 0 ? (
              <p className="text-[12.5px] text-muted-foreground px-1 py-8 text-center">No reviews to show.</p>
            ) : (
              shownReviews.map((r) => {
                const editing = openEditor[r.reviewId];
                return (
                  <div key={r.reviewId} className="rounded-2xl border border-border/60 bg-card/40 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium truncate">{r.reviewer}</p>
                        <div className="mt-0.5 flex items-center gap-2">
                          <StarRow n={r.starRating} />
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {fmtDate(r.createTime)}
                          </span>
                        </div>
                      </div>
                      {r.reply ? (
                        <span className="shrink-0 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/25">
                          Replied
                        </span>
                      ) : (
                        <span className="shrink-0 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-amber-600 dark:text-amber-400 ring-1 ring-inset ring-amber-500/25">
                          Needs reply
                        </span>
                      )}
                    </div>

                    {r.comment && (
                      <p className="mt-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                        {r.comment}
                      </p>
                    )}

                    {/* Existing owner reply */}
                    {r.reply && !editing && (
                      <div className="mt-3 rounded-xl bg-muted/60 px-3.5 py-2.5 ring-1 ring-inset ring-border/50">
                        <p className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Your reply
                        </p>
                        <p className="mt-1 text-[12.5px] leading-relaxed whitespace-pre-wrap break-words">
                          {r.reply.comment}
                        </p>
                        <div className="mt-2 flex gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1.5"
                            disabled={busy}
                            onClick={() => {
                              setDrafts((d) => ({ ...d, [r.reviewId]: r.reply?.comment ?? "" }));
                              setOpenEditor((e) => ({ ...e, [r.reviewId]: true }));
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 gap-1.5 text-destructive"
                            disabled={busy}
                            onClick={() => removeReply(r)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* Draft / edit composer */}
                    {editing ? (
                      <div className="mt-3 space-y-2">
                        <Textarea
                          value={drafts[r.reviewId] ?? ""}
                          onChange={(e) => setDrafts((d) => ({ ...d, [r.reviewId]: e.target.value }))}
                          rows={3}
                          className="text-[13px]"
                          placeholder="Write a reply…"
                        />
                        <div className="flex gap-2">
                          <Button size="sm" className="h-8 gap-1.5" disabled={busy} onClick={() => post(r)}>
                            <Send className="h-3.5 w-3.5" />
                            Post reply
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8"
                            disabled={busy}
                            onClick={() => setOpenEditor((e) => ({ ...e, [r.reviewId]: false }))}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : (
                      !r.reply && (
                        <div className="mt-3">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1.5"
                            disabled={busy}
                            onClick={() => draft(r)}
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            Draft reply (AI)
                          </Button>
                        </div>
                      )
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </section>
    </div>
  );
}
