"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Download, History, MoreHorizontal, Plus, Search, Settings2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { dismissRun, getContentData, retryRun, writeTopicNow } from "@/actions/blog-content";
import { makePostQaVideo } from "@/actions/blog-qa-video";
import {
  asVideoRow,
  iconSlots,
  buildContentRows,
  countByFilter,
  defaultFilter,
  settleRuns,
  shouldPoll,
  type ContentAction,
  type ContentData,
  type ContentFilter,
  type ContentRowView,
  type TrackedRun,
} from "@/lib/blog/content-row";
import type { StartRunResult } from "@/lib/blog/content-runs";
import type { PanelFocus } from "@/lib/blog/placement-actions";
import { BlogSettingsSheet } from "@/components/automations/BlogSettingsSheet";
import { BlogPostPanel } from "./BlogPostPanel";
import { teamBlogPostActions, teamChooserActions } from "./content-actions";
import { PostVideoDialog } from "./PostVideoDialog";
import { ChooseIdeasDialog } from "./ChooseIdeasDialog";
import { ClientSelect } from "./ClientSelect";
import { ContentRow } from "./ContentRow";
import { FindIdeasDialog } from "./FindIdeasDialog";
import { FinishSetupDialog } from "./FinishSetupDialog";
import { KeywordHistoryDialog } from "./KeywordHistoryDialog";
import { NewPostDialog } from "./NewPostDialog";
import { downloadTrackerCsv } from "./tracker-csv";

const ALL = "__all";
const POLL_MS = 15_000;
const DETAILS_KEY = "content:details";
const DETAILS_EVENT = "content:details-changed";

const FILTERS: { id: ContentFilter; label: string }[] = [
  { id: "NEEDS_YOU", label: "Needs you" },
  { id: "IDEAS", label: "Ideas" },
  { id: "IN_PROGRESS", label: "In progress" },
  { id: "PUBLISHED", label: "Published" },
  { id: "VIDEOS", label: "Videos" },
  { id: "REJECTED", label: "Rejected" },
];

const readDetails = () => {
  try {
    return window.localStorage.getItem(DETAILS_KEY) === "1";
  } catch {
    return false;
  }
};
const subscribeDetails = (cb: () => void) => {
  window.addEventListener(DETAILS_EVENT, cb);
  return () => window.removeEventListener(DETAILS_EVENT, cb);
};
const writeDetails = (on: boolean) => {
  try {
    window.localStorage.setItem(DETAILS_KEY, on ? "1" : "0");
  } catch {
    // Remembering the switch is a convenience; the page works without it.
  }
  window.dispatchEvent(new Event(DETAILS_EVENT));
};

type ClientOpt = { id: string; businessName: string; scheduled?: boolean };

/**
 * Every client's posts and ideas as one list: each row says where it stands and has
 * one button for its next step. Also the team's project Content tab (`fixedClient`).
 */
export function ContentView({
  initial,
  clients,
  fixedClient,
}: {
  initial: ContentData;
  clients: ClientOpt[];
  fixedClient?: { id: string; name: string };
}) {
  const [data, setData] = useState(initial);
  const [client, setClient] = useState(fixedClient?.id ?? ALL);
  const [picked, setPicked] = useState<ContentFilter | null>(null);
  const [sticky, setSticky] = useState<Set<string>>(new Set());
  const [starting, setStarting] = useState<string | null>(null);
  const [openPost, setOpenPost] = useState<{ id: string; focus?: PanelFocus } | null>(null);
  const [videoPost, setVideoPost] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    | { kind: "new" | "ideas"; clientId?: string }
    | { kind: "choose"; researchId: string }
    | { kind: "setup"; clientId: string }
    | { kind: "pickSettings" }
    | { kind: "history" }
    | null
  >(null);
  const [settingsFor, setSettingsFor] = useState<(ClientOpt & { focus?: "wordpress" }) | null>(null);
  const [pickId, setPickId] = useState("");
  const details = useSyncExternalStore(subscribeDetails, readDetails, () => false);

  const clientFilter = client === ALL ? undefined : client;
  const tracked = useRef<TrackedRun[]>(settleRuns([], initial.runs, undefined).tracked);

  /** Applies fresh data and says what finished since the last look. */
  const refetch = useCallback(
    async (c: string | undefined = clientFilter) => {
      const next = await getContentData(c);
      const settled = settleRuns(tracked.current, next.runs, c ?? fixedClient?.id);
      tracked.current = settled.tracked;
      for (const { label, failed } of settled.finished) {
        if (failed) toast.error(`"${label}" didn't finish`);
        else
          toast.success(label === "New ideas" ? "New ideas are ready" : `"${label}" is ready`, {
            action: { label: "Show me", onClick: () => setPicked("NEEDS_YOU") },
          });
      }
      setData(next);
    },
    [clientFilter, fixedClient?.id]
  );

  const poll = shouldPoll(data);
  useEffect(() => {
    if (!poll) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") refetch().catch(() => {}); // the next tick tries again
    }, POLL_MS);
    return () => clearInterval(t);
  }, [poll, refetch]);

  const rows = buildContentRows(data);
  const counts = countByFilter(rows);
  const visibleFilters = FILTERS.filter((f) => f.id !== "REJECTED" || counts.REJECTED > 0);
  const filter: ContentFilter = picked && visibleFilters.some((f) => f.id === picked) ? picked : defaultFilter(counts);
  const shown = rows.filter((r) => r.filters.includes(filter) || sticky.has(r.key));
  const slots = iconSlots(shown);

  const choose = (f: ContentFilter) => {
    setPicked(f);
    setSticky(new Set());
  };
  const nameOf = (id: string) => clients.find((c) => c.id === id)?.businessName ?? fixedClient?.name ?? "";
  const openSettings = (id: string, focus?: "wordpress") =>
    setSettingsFor({ ...(clients.find((c) => c.id === id) ?? { id, businessName: nameOf(id) }), focus });

  const started = async (key: string | null, clientId: string, r: StartRunResult) => {
    if (r.ok) {
      if (key) setSticky((s) => new Set(s).add(key));
    } else if (r.code === "SETUP") setDialog({ kind: "setup", clientId });
    else toast.error(r.message);
    await refetch();
  };

  const startFrom = async (row: ContentRowView, call: () => Promise<StartRunResult>) => {
    setStarting(row.key);
    try {
      await started(row.key, row.clientAccountId, await call());
    } catch {
      toast.error("That didn't go through. Try again");
    } finally {
      setStarting(null);
    }
  };

  /** Starts the video in the background; the row keeps its place and says how it's going. */
  const makeVideo = async (row: ContentRowView, blogPostId: string) => {
    try {
      const r = await makePostQaVideo(blogPostId);
      if (!r.ok) return void toast.error(r.error);
      setSticky((s) => new Set(s).add(row.key));
      toast.success(`Making a video for "${row.title}". This usually takes 10 to 30 minutes`, {
        action: { label: "Show me", onClick: () => choose("VIDEOS") },
      });
      await refetch();
    } catch {
      toast.error("That didn't go through. Try again");
    }
  };

  const onAction = async (row: ContentRowView, action: ContentAction) => {
    switch (action.kind) {
      case "MAKE_VIDEO":
        setStarting(row.key);
        return makeVideo(row, action.blogPostId).finally(() => setStarting(null));
      case "WRITE":
        return startFrom(row, () => writeTopicNow(action.topicId));
      case "RETRY":
        return startFrom(row, () => retryRun(action.runId));
      case "CHOOSE":
        return setDialog({ kind: "choose", researchId: action.researchId });
      case "SETUP":
        return setDialog({ kind: "setup", clientId: action.clientAccountId });
      case "PUBLISHING_SETUP":
        return openSettings(action.clientAccountId, "wordpress");
      case "PANEL":
        return setOpenPost({ id: action.blogPostId, focus: action.focus });
      case "VIDEO":
        return setVideoPost(action.blogPostId);
      case "LINK":
        return void window.open(action.url, "_blank", "noopener,noreferrer");
    }
  };

  /** A run started from a dialog: show it, even when the list is filtered to another client. */
  const startedFromDialog = (clientId: string) => {
    choose("IN_PROGRESS");
    const scope = !fixedClient && clientFilter && clientFilter !== clientId ? clientId : clientFilter;
    if (scope !== clientFilter) setClient(clientId);
    void refetch(scope);
  };
  const openChooser = (researchId: string) => setDialog({ kind: "choose", researchId });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {!fixedClient && (
          <ClientSelect
            value={client}
            onChange={(v) => {
              setClient(v);
              setSticky(new Set());
              void refetch(v === ALL ? undefined : v);
            }}
            clients={clients}
            allLabel="All clients"
            className="h-9 w-56"
          />
        )}
        <Button
          variant="outline"
          size="sm"
          className="h-9 gap-1.5"
          onClick={() => (clientFilter ? openSettings(clientFilter) : setDialog({ kind: "pickSettings" }))}
        >
          <Settings2 className="h-3.5 w-3.5" />
          Blog settings
        </Button>
        <label className="ml-1 flex cursor-pointer items-center gap-2 text-[12.5px] text-muted-foreground">
          <Switch checked={details} onCheckedChange={writeDetails} aria-label="Show details" />
          Show details
        </label>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="h-9 w-9 p-0" aria-label="More">
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                disabled={data.rows.length === 0}
                onClick={() => downloadTrackerCsv(data.rows, clientFilter ? nameOf(clientFilter) : "all-clients")}
              >
                <Download className="mr-2 h-3.5 w-3.5" />
                Download CSV
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setDialog({ kind: "history" })}>
                <History className="mr-2 h-3.5 w-3.5" />
                Keyword history
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="outline" size="sm" className="h-9 gap-1.5" onClick={() => setDialog({ kind: "ideas", clientId: clientFilter })}>
            <Search className="h-3.5 w-3.5" />
            Find new ideas
          </Button>
          <Button size="sm" className="h-9 gap-1.5" onClick={() => setDialog({ kind: "new", clientId: clientFilter })}>
            <Plus className="h-3.5 w-3.5" />
            New post
          </Button>
        </div>
      </div>

      <div role="tablist" aria-label="Filter posts" className="flex flex-wrap gap-1.5">
        {visibleFilters.map((f) => {
          const active = f.id === filter;
          return (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => choose(f.id)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-medium ring-1 ring-inset transition-colors ${
                active ? "bg-primary/12 text-primary ring-primary/30" : "text-muted-foreground ring-border/60 hover:bg-muted/50 hover:text-foreground"
              }`}
            >
              {f.label}
              <span className="tabular-nums opacity-80">{counts[f.id]}</span>
            </button>
          );
        })}
      </div>

      {shown.length === 0 ? (
        <EmptyState
          filter={filter}
          onSeeIdeas={() => choose("IDEAS")}
          onFindIdeas={() => setDialog({ kind: "ideas", clientId: clientFilter })}
          onSeeDrafts={() => choose("NEEDS_YOU")}
        />
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-border/60 bg-card">
          {shown.map((r) => (
            <ContentRow
              key={r.key}
              row={filter === "VIDEOS" ? asVideoRow(r) : r}
              showClient={!fixedClient && !clientFilter}
              details={details}
              starting={starting === r.key}
              onAction={onAction}
              onOpen={(id, focus) => setOpenPost({ id, focus })}
              onChanged={() => void refetch()}
              onDismiss={async (id) => {
                await dismissRun(id);
                await refetch();
              }}
              onMakeVideo={makeVideo}
              slots={slots}
            />
          ))}
        </ul>
      )}

      {dialog?.kind === "new" && (
        <NewPostDialog
          clients={clients}
          defaultClientId={dialog.clientId}
          onOpenChange={(o) => !o && setDialog(null)}
          onStarted={startedFromDialog}
          onNeedsSetup={(clientId) => setDialog({ kind: "setup", clientId })}
          onFindIdeas={(clientId) => setDialog({ kind: "ideas", clientId })}
          onChooseIdeas={openChooser}
        />
      )}
      {dialog?.kind === "ideas" && (
        <FindIdeasDialog
          clients={clients}
          defaultClientId={dialog.clientId}
          onOpenChange={(o) => !o && setDialog(null)}
          onStarted={startedFromDialog}
          onNeedsSetup={(clientId) => setDialog({ kind: "setup", clientId })}
          onChooseIdeas={openChooser}
        />
      )}
      {dialog?.kind === "choose" && (
        <ChooseIdeasDialog
          researchId={dialog.researchId}
          details={details}
          actions={teamChooserActions}
          onOpenChange={(o) => !o && setDialog(null)}
          onDone={(saved) => {
            if (saved) choose("IDEAS");
            void refetch();
          }}
        />
      )}
      {dialog?.kind === "setup" && (
        <FinishSetupDialog
          clientAccountId={dialog.clientId}
          clientName={nameOf(dialog.clientId)}
          onOpenChange={(o) => !o && setDialog(null)}
          onChanged={() => void refetch()}
        />
      )}
      {dialog?.kind === "history" && <KeywordHistoryDialog clientAccountId={clientFilter} onOpenChange={(o) => !o && setDialog(null)} />}
      {dialog?.kind === "pickSettings" && (
        <Dialog open onOpenChange={(o) => !o && setDialog(null)}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Blog settings</DialogTitle>
              <DialogDescription>Which client?</DialogDescription>
            </DialogHeader>
            <ClientSelect value={pickId} onChange={setPickId} clients={clients} className="h-9" />
            <DialogFooter>
              <Button variant="ghost" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button
                disabled={!pickId}
                onClick={() => {
                  openSettings(pickId);
                  setDialog(null);
                }}
              >
                Open settings
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {settingsFor && (
        <BlogSettingsSheet
          key={settingsFor.id}
          clientAccountId={settingsFor.id}
          clientName={settingsFor.businessName}
          scheduled={settingsFor.scheduled}
          focus={settingsFor.focus}
          open
          onOpenChange={(o) => {
            if (o) return;
            setSettingsFor(null);
            void refetch();
          }}
        />
      )}

      {videoPost && (
        <PostVideoDialog
          key={videoPost}
          postId={videoPost}
          onOpenChange={(o) => !o && setVideoPost(null)}
          onChanged={() => void refetch()}
          onOpenSettings={(clientId) => openSettings(clientId)}
        />
      )}

      {openPost && (
        <BlogPostPanel
          key={`${openPost.id}:${openPost.focus ?? ""}`}
          id={openPost.id}
          focus={openPost.focus}
          actions={teamBlogPostActions}
          onOpenChange={(o) => !o && setOpenPost(null)}
          onChanged={() => void refetch()}
          onOpenSettings={openSettings}
        />
      )}
    </div>
  );
}

function EmptyState({
  filter,
  onSeeIdeas,
  onFindIdeas,
  onSeeDrafts,
}: {
  filter: ContentFilter;
  onSeeIdeas: () => void;
  onFindIdeas: () => void;
  onSeeDrafts: () => void;
}) {
  const copy: Record<ContentFilter, { title: string; body: string }> = {
    NEEDS_YOU: { title: "Nothing needs you right now", body: "Pick an idea to write next." },
    IDEAS: { title: "No ideas yet", body: "Find topics this client could rank for, then choose which ones to keep." },
    IN_PROGRESS: { title: "Nothing is being worked on", body: "Posts show here while they're being written or waiting for the client." },
    PUBLISHED: { title: "Nothing published yet", body: "Posts show here once they're live." },
    VIDEOS: { title: "No videos yet", body: "Click Make video on a draft. Its video shows here while it's being made and shared." },
    REJECTED: { title: "Nothing rejected", body: "Rejected drafts show here with their notes." },
  };
  return (
    <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-12 text-center">
      <span className="mx-auto grid h-11 w-11 place-items-center rounded-xl bg-primary/12 ring-1 ring-inset ring-primary/20">
        <Sparkles className="h-5 w-5 text-primary" />
      </span>
      <p className="mt-3 text-[14px] font-semibold">{copy[filter].title}</p>
      <p className="mx-auto mt-1 max-w-sm text-[12.5px] leading-relaxed text-muted-foreground">{copy[filter].body}</p>
      {filter === "NEEDS_YOU" && (
        <Button variant="outline" size="sm" className="mt-4" onClick={onSeeIdeas}>
          See ideas
        </Button>
      )}
      {filter === "IDEAS" && (
        <Button size="sm" className="mt-4" onClick={onFindIdeas}>
          Find new ideas
        </Button>
      )}
      {filter === "VIDEOS" && (
        <Button variant="outline" size="sm" className="mt-4" onClick={onSeeDrafts}>
          See drafts
        </Button>
      )}
    </div>
  );
}
