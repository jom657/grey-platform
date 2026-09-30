"use client";

import { useState, useTransition } from "react";
import { formatDistanceToNow } from "date-fns";
import type { BlogPostStatus } from "@prisma/client";
import { Loader2, Newspaper, AlertTriangle, RefreshCw, Plus, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { listBlogPosts } from "@/actions/blog";
import { CHANNEL_LABELS } from "@/lib/blog/constants";
import { BlogPostPanel } from "./BlogPostPanel";
import { CreatePostDialog } from "./CreatePostDialog";
import { BlogSettingsSheet } from "@/components/automations/BlogSettingsSheet";
import { Chip, POST_STATUS, SOCIAL_STATUS, TOPIC_SOURCE, SHORT_CHANNEL, postStatusLabel } from "./shared";

type Row = Awaited<ReturnType<typeof listBlogPosts>>[number];
type ClientOpt = { id: string; businessName: string; scheduled: boolean };
const ALL = "all";
const TH = "p-2.5 text-left text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap";
const TD = "p-2.5 align-middle";

export function BlogPostsView({
  initialPosts,
  clients,
}: {
  initialPosts: Row[];
  clients: ClientOpt[];
}) {
  const [rows, setRows] = useState<Row[]>(initialPosts);
  const [client, setClient] = useState<string>(ALL);
  const [status, setStatus] = useState<string>(ALL);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [settingsFor, setSettingsFor] = useState<ClientOpt | null>(null);
  const [picking, setPicking] = useState(false);
  const [pickId, setPickId] = useState("");
  const selectedClient = clients.find((c) => c.id === client) ?? null;
  const [loading, startLoading] = useTransition();

  const refetch = (c = client, st = status) =>
    startLoading(async () => {
      setRows(
        await listBlogPosts({
          ...(c !== ALL ? { clientAccountId: c } : {}),
          ...(st !== ALL ? { status: st as BlogPostStatus } : {}),
        })
      );
    });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={client}
          onValueChange={(v) => {
            setClient(v);
            refetch(v, status);
          }}
        >
          <SelectTrigger className="h-9 w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All clients</SelectItem>
            {clients.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.businessName}
                {c.scheduled && <span className="ml-1.5 text-[11px] text-muted-foreground">· scheduled</span>}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          size="sm"
          className="h-9 gap-1.5"
          title={selectedClient ? `Blog settings for ${selectedClient.businessName}` : "Blog settings for a client"}
          onClick={() => (selectedClient ? setSettingsFor(selectedClient) : setPicking(true))}
        >
          <Settings2 className="h-3.5 w-3.5" />
          Blog settings
        </Button>
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v);
            refetch(client, v);
          }}
        >
          <SelectTrigger className="h-9 w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All statuses</SelectItem>
            {(Object.keys(POST_STATUS) as BlogPostStatus[]).map((s) => (
              <SelectItem key={s} value={s}>
                {POST_STATUS[s].label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button variant="outline" size="sm" className="h-9 gap-1.5 ml-auto" disabled={loading} onClick={() => refetch()}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
        <Button size="sm" className="h-9 gap-1.5" onClick={() => setCreating(true)}>
          <Plus className="h-3.5 w-3.5" />
          Create post
        </Button>
      </div>

      {loading && rows.length === 0 ? (
        <div className="flex justify-center py-14">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-14 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-sky-500/10 ring-1 ring-inset ring-sky-500/20">
            <Newspaper className="h-5 w-5 text-sky-500 dark:text-sky-400" />
          </span>
          <p className="mt-3 text-[14px] font-semibold">No blog posts yet</p>
          <p className="mt-1 mx-auto max-w-sm text-[12.5px] text-muted-foreground leading-relaxed">
            Click Create post to have the agent write one now, or add clients in Automations → Blog &amp; Social for scheduled
            posts.
          </p>
        </div>
      ) : (
        <div className="overflow-auto rounded-2xl border border-border/60 max-h-[70vh]">
          <table className="w-full min-w-[900px] text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-card">
              <tr>
                <th className={TH}>Client</th>
                <th className={TH}>Title</th>
                <th className={TH}>Topic</th>
                <th className={TH}>Image</th>
                <th className={TH}>Status</th>
                <th className={TH}>Channels</th>
                <th className={TH}>Created</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => setOpenId(r.id)}
                  className="cursor-pointer border-t border-border/50 hover:bg-muted/30"
                >
                  <td className={`${TD} whitespace-nowrap font-medium`}>{r.clientAccount.businessName}</td>
                  <td className={`${TD} max-w-[340px]`}>
                    <p className="truncate font-medium">{r.title}</p>
                    <p className="truncate text-[11.5px] text-muted-foreground">{r.keyword}</p>
                  </td>
                  <td className={TD}>
                    <Chip className={TOPIC_SOURCE[r.topicSource].cls}>{TOPIC_SOURCE[r.topicSource].label}</Chip>
                  </td>
                  <td className={`${TD} whitespace-nowrap text-muted-foreground`}>
                    <span className="inline-flex items-center gap-1">
                      {r.imageSource === "PHOTO" ? "Photo" : r.imageSource === "AI" ? "AI" : "—"}
                      {r.warning && <AlertTriangle className="h-3.5 w-3.5 text-amber-500" aria-label={r.warning} />}
                    </span>
                  </td>
                  <td className={TD}>
                    <Chip className={POST_STATUS[r.status].cls}>{postStatusLabel(r.status, r.manual)}</Chip>
                  </td>
                  <td className={TD}>
                    <div className="flex flex-wrap gap-1">
                      {r.socialPosts.map((s) => (
                        <span
                          key={s.id}
                          title={`${CHANNEL_LABELS[s.channel]}: ${SOCIAL_STATUS[s.status].label}`}
                          className="inline-flex items-center gap-1 rounded-md bg-muted/60 px-1.5 py-0.5 text-[10.5px] font-semibold text-muted-foreground"
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${SOCIAL_STATUS[s.status].dot}`} />
                          {SHORT_CHANNEL[s.channel]}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className={`${TD} whitespace-nowrap text-muted-foreground`}>
                    {formatDistanceToNow(new Date(r.createdAt), { addSuffix: true })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Blog settings</DialogTitle>
            <DialogDescription>Which client?</DialogDescription>
          </DialogHeader>
          <Select value={pickId} onValueChange={setPickId}>
            <SelectTrigger className="h-9">
              <SelectValue placeholder="Choose a client" />
            </SelectTrigger>
            <SelectContent>
              {clients.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.businessName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPicking(false)}>
              Cancel
            </Button>
            <Button
              disabled={!pickId}
              onClick={() => {
                setSettingsFor(clients.find((c) => c.id === pickId) ?? null);
                setPicking(false);
              }}
            >
              Open settings
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {settingsFor && (
        <BlogSettingsSheet
          key={settingsFor.id}
          clientAccountId={settingsFor.id}
          clientName={settingsFor.businessName}
          scheduled={settingsFor.scheduled}
          open
          onOpenChange={(o) => !o && setSettingsFor(null)}
        />
      )}

      {creating && (
        <CreatePostDialog
          open
          onOpenChange={setCreating}
          clients={clients}
          defaultClientId={selectedClient?.id}
          onCreated={(newId) => {
            refetch();
            if (newId) setOpenId(newId);
          }}
        />
      )}

      {openId && (
        <BlogPostPanel
          key={openId}
          id={openId}
          onOpenChange={(o) => !o && setOpenId(null)}
          onChanged={() => refetch()}
        />
      )}
    </div>
  );
}
