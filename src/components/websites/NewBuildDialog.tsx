"use client";

// Starts a website build: find an active client, see the builds it already has, start and go to the chat.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { listWebsiteBuilds, searchWebsiteClients } from "@/actions/websites";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { BuildSummary, WebsiteClient } from "@/lib/websites/read";
import { stageLabel } from "@/lib/websites/stages";
import { clientsFound } from "./labels";
import { startBuild } from "./start-build";

const TYPING_MS = 250;
const SEARCH_FAILED = "The search didn't work. Type again to retry.";

export function NewBuildDialog({
  open,
  onOpenChange,
  agencyId,
  client,
  fromAddress,
  rereadList,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agencyId: string | null;
  client: WebsiteClient | null;
  /** Opened by the address (?client=): going on replaces it, so Back doesn't open the dialog again. */
  fromAddress: boolean;
  /** Reads the list behind the dialog again. */
  rereadList: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New build</DialogTitle>
          <DialogDescription>Pick the client this website is for.</DialogDescription>
        </DialogHeader>
        {/* Inside the content, so every opening starts fresh. */}
        <NewBuildForm agencyId={agencyId} client={client} fromAddress={fromAddress} rereadList={rereadList} />
      </DialogContent>
    </Dialog>
  );
}

export function NewBuildForm({
  agencyId,
  client,
  fromAddress,
  rereadList,
}: {
  agencyId: string | null;
  client: WebsiteClient | null;
  fromAddress: boolean;
  rereadList: () => void;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState(client);
  const [starting, setStarting] = useState(false);
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  async function start() {
    if (!picked) return;
    setStarting(true);
    const started = await startBuild(picked.id, {
      isOpen: () => here.current,
      go: (buildId) => router[fromAddress ? "replace" : "push"](`/websites/${encodeURIComponent(buildId)}`),
      rereadList,
    });
    // After a start the button keeps spinning until the build's page is there.
    if (!started) setStarting(false);
  }

  return (
    <div className="min-w-0 space-y-4">
      {picked ? (
        <PickedClient client={picked} disabled={starting} replace={fromAddress} onChange={() => setPicked(null)} />
      ) : (
        <ClientSearch agencyId={agencyId} onPick={setPicked} />
      )}
      <div className="flex justify-end">
        {/* Keyed, so picking a client moves the focus from its (gone) row to the button. */}
        <Button
          key={picked ? "ready" : "empty"}
          type="button"
          className="h-10"
          autoFocus={!!picked}
          disabled={!picked || starting}
          onClick={() => void start()}
        >
          {starting && <Loader2 className="animate-spin" />}
          Start build
        </Button>
      </div>
    </div>
  );
}

function ClientSearch({ agencyId, onPick }: { agencyId: string | null; onPick: (client: WebsiteClient) => void }) {
  const [query, setQuery] = useState("");
  // The answer with the text it is for: until it matches the box, the search is still going.
  const [found, setFound] = useState<{ query: string; clients: WebsiteClient[]; failed?: boolean } | null>(null);
  const searching = found?.query !== query;

  useEffect(() => {
    let late = false;
    const timer = setTimeout(
      async () => {
        let next: { query: string; clients: WebsiteClient[]; failed?: boolean };
        try {
          const res = await searchWebsiteClients({ query, agencyId: agencyId ?? undefined });
          next = Array.isArray(res) ? { query, clients: res } : { query, clients: [], failed: true };
        } catch {
          next = { query, clients: [], failed: true };
        }
        if (!late) setFound(next);
      },
      query ? TYPING_MS : 0,
    );
    return () => {
      late = true;
      clearTimeout(timer);
    };
  }, [query, agencyId]);

  return (
    <div className="space-y-2">
      <Input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        maxLength={100}
        autoFocus
        placeholder="Search clients"
        aria-label="Search clients"
        className="h-10"
      />
      {/* Read out by a screen reader: only this line, not every client in the list. */}
      <p aria-live="polite" className="sr-only">
        {found?.failed ? SEARCH_FAILED : found ? clientsFound(found.clients.length) : ""}
      </p>
      <div className="min-h-10">
        {searching && !found?.clients.length ? (
          <p className="flex min-h-10 items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Searching…
          </p>
        ) : found?.failed ? (
          <p className="flex min-h-10 items-center text-sm text-destructive">{SEARCH_FAILED}</p>
        ) : !found?.clients.length ? (
          <p className="flex min-h-10 items-center text-sm text-muted-foreground">{clientsFound(0)}</p>
        ) : (
          <ul className="max-h-72 overflow-y-auto rounded-md border border-border">
            {found.clients.map((c) => (
              <li key={c.id} className="border-b border-border last:border-b-0">
                <button
                  type="button"
                  onClick={() => onPick(c)}
                  className="flex min-h-11 w-full flex-col justify-center px-3 py-2 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="block w-full truncate text-sm font-medium text-foreground">{c.name}</span>
                  <span className="block w-full truncate text-xs text-muted-foreground">{c.agencyName}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function PickedClient({
  client,
  disabled,
  replace,
  onChange,
}: {
  client: WebsiteClient;
  disabled: boolean;
  /** Links replace the address in the browser's history (see fromAddress). */
  replace: boolean;
  onChange: () => void;
}) {
  const [builds, setBuilds] = useState<BuildSummary[]>([]);

  useEffect(() => {
    let late = false;
    // Only a note: when it can't be read, a build can still be started.
    listWebsiteBuilds({ clientAccountId: client.id })
      .then((res) => {
        if (!late && Array.isArray(res)) setBuilds(res);
      })
      .catch(() => {});
    return () => {
      late = true;
    };
  }, [client.id]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">{client.name}</p>
          <p className="truncate text-xs text-muted-foreground">{client.agencyName}</p>
        </div>
        <Button type="button" variant="ghost" size="sm" className="h-10" disabled={disabled} onClick={onChange}>
          Change
        </Button>
      </div>
      {builds.length > 0 && (
        <div className="rounded-md bg-[var(--warn-soft)] px-3 py-2 text-sm text-foreground">
          <p>This client already has a build</p>
          <ul className="max-h-40 overflow-y-auto">
            {builds.map((b) => (
              <li key={b.id}>
                <Link
                  href={`/websites/${encodeURIComponent(b.id)}`}
                  replace={replace}
                  className="flex min-h-10 items-center gap-2 rounded-md outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="min-w-0 truncate font-medium">{b.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{stageLabel(b.stage)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
