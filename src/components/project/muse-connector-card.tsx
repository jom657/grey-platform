"use client";

// Muse connector UI. Issues per-client keys a client's Muse (Meta's personal
// agent, "MagBot") uses to read this project and report progress.
//
// One panel, three mounts:
//  - MuseConnectorCard    → Project Settings (self-gating: renders nothing for
//                           viewers who aren't ADMIN/MANAGER)
//  - MuseConnectorDialog  → quick action from the Projects table and the
//                           Client Management → Clients table
// Keys are shown ONCE (only a hash is stored). A lost key = "Rotate" or a new key.

import { useCallback, useEffect, useState, useTransition } from "react";
import {
  createMuseKey,
  listMuseKeys,
  revokeMuseKey,
  rotateMuseKey,
  type MuseActivityRow,
  type MuseKeyRow,
} from "@/actions/muse-keys";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { usePlatformBrand } from "@/components/shared/brand-context";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { Bot, Check, Copy, KeyRound, Loader2, MessageSquareText, Plus, RefreshCw, ShieldOff } from "lucide-react";

const DESCRIPTION =
  "Lets this client's Muse read their tasks, details, forms and knowledge, and report progress. Never shares credentials.";

function fmt(iso: string | null): string {
  if (!iso) return "Never";
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function keyState(k: MuseKeyRow): { label: string; tone: string; usable: boolean } {
  if (k.revokedAt) return { label: "Revoked", tone: "bg-muted text-muted-foreground ring-border", usable: false };
  if (k.expiresAt) {
    const ms = new Date(k.expiresAt).getTime() - Date.now();
    if (ms <= 0) return { label: "Expired", tone: "bg-muted text-muted-foreground ring-border", usable: false };
    const h = Math.max(1, Math.round(ms / 3_600_000));
    return {
      label: `Expires in ${h}h`,
      tone: "bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-amber-500/25",
      usable: true,
    };
  }
  return {
    label: "Active",
    tone: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25",
    usable: true,
  };
}

/** Plain-words message the team texts to an owner who sets MagBot up alone. */
export function buildSetupMessage(openApiUrl: string, token: string, keyLabel: string, connectorName: string): string {
  const first = keyLabel.replace(/'s\b.*$/i, "").trim().split(/\s+/)[0];
  const hi = first && !/^client$/i.test(first) ? `Hi ${first}` : "Hi";
  return [
    `${hi}, here is your 5-minute MagBot setup. Open the Muse app, go to Settings, then Connectors, then Add custom connector.`,
    "",
    `1. Paste this link: ${openApiUrl}`,
    `2. When it asks how to sign in, pick API key and paste this key: ${token}`,
    `3. Name it ${connectorName} and tap Save.`,
    "",
    `Then ask MagBot: "Use ${connectorName} and tell me what I still need to do." Please keep the key private. Reply here if you get stuck and we will do it with you on a quick call.`,
  ].join("\n");
}

function CopyButton({ value, label, icon }: { value: string; label: string; icon?: "message" }) {
  const [copied, setCopied] = useState(false);
  const Icon = copied ? Check : icon === "message" ? MessageSquareText : Copy;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      <Icon className="mr-1.5 h-3.5 w-3.5" />
      {copied ? "Copied" : label}
    </Button>
  );
}

type PanelState = "loading" | "denied" | "ready";

/** Keys + activity for one project. `frame="card"` wraps it for Project Settings. */
export function MuseConnectorPanel({ projectId, frame = "plain" }: { projectId: string; frame?: "card" | "plain" }) {
  const [state, setState] = useState<PanelState>("loading");
  const [keys, setKeys] = useState<MuseKeyRow[]>([]);
  const [activity, setActivity] = useState<MuseActivityRow[]>([]);
  const [openApiUrl, setOpenApiUrl] = useState("");
  const { houseName } = usePlatformBrand(); // TODO(brand): use the client's agency brand
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [issued, setIssued] = useState<{ token: string; label: string } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "revoke" | "rotate"; key: MuseKeyRow } | null>(null);
  const [isPending, startTransition] = useTransition();

  const apply = useCallback((res: Awaited<ReturnType<typeof listMuseKeys>>) => {
    if (!res.ok) {
      setState("denied");
      return;
    }
    setState("ready");
    setKeys(res.data.keys);
    setActivity(res.data.activity);
    setOpenApiUrl(res.data.openApiUrl);
  }, []);

  const load = useCallback(async () => apply(await listMuseKeys(projectId)), [apply, projectId]);

  useEffect(() => {
    let alive = true;
    listMuseKeys(projectId).then((res) => {
      if (alive) apply(res);
    });
    return () => {
      alive = false;
    };
  }, [apply, projectId]);

  if (frame === "card" && state !== "ready") return null;
  if (state === "loading") {
    return (
      <div className="flex h-32 items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (state === "denied") {
    return <p className="text-sm text-muted-foreground">Only admins and managers can manage MagBot keys.</p>;
  }

  const create = () => {
    setError("");
    const label = name.trim() || "Client Muse";
    startTransition(async () => {
      const res = await createMuseKey(projectId, label);
      if (!res.ok) return setError(res.error);
      setName("");
      setIssued({ token: res.data.token, label });
      await load();
    });
  };

  const runConfirm = () => {
    if (!confirm) return;
    const { kind, key } = confirm;
    setConfirm(null);
    setError("");
    startTransition(async () => {
      if (kind === "revoke") {
        const res = await revokeMuseKey(projectId, key.id);
        if (!res.ok) setError(res.error);
      } else {
        const res = await rotateMuseKey(projectId, key.id);
        if (!res.ok) setError(res.error);
        else setIssued({ token: res.data.token, label: key.name });
      }
      await load();
    });
  };

  const body = (
    <div className="space-y-5">
      {error && <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Label, e.g. Adam's Muse"
          maxLength={80}
          disabled={isPending}
          className="h-10"
        />
        <Button onClick={create} disabled={isPending} className="shrink-0">
          {isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
          Generate key
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 p-3 text-[13px] dark:bg-card/40">
        <span className="text-muted-foreground">OpenAPI URL</span>
        <code className="min-w-0 flex-1 truncate font-mono text-xs">{openApiUrl}</code>
        <CopyButton value={openApiUrl} label="Copy" />
      </div>

      {keys.length === 0 ? (
        <p className="text-sm text-muted-foreground">No keys yet. Generate one to connect this client&apos;s Muse.</p>
      ) : (
        <ul className="divide-y divide-border/60 rounded-lg border border-border/60">
          {keys.map((k) => {
            const st = keyState(k);
            return (
              <li key={k.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate text-sm font-medium">{k.name}</span>
                    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset", st.tone)}>
                      {st.label}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                    <code className="font-mono">{k.tokenPrefix}…</code> · created {fmt(k.createdAt)}
                    {k.createdBy ? ` by ${k.createdBy}` : ""} · last used {fmt(k.lastUsedAt)}
                  </p>
                </div>
                {st.usable && (
                  <div className="flex shrink-0 gap-2">
                    {!k.expiresAt && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isPending}
                        title="Lost the key? Get a new one; this one keeps working 24 hours."
                        onClick={() => setConfirm({ kind: "rotate", key: k })}
                      >
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                        New key
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isPending}
                      className="text-destructive hover:text-destructive"
                      onClick={() => setConfirm({ kind: "revoke", key: k })}
                    >
                      <ShieldOff className="mr-1.5 h-3.5 w-3.5" />
                      Revoke
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div>
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
          Recent activity
        </p>
        {activity.length === 0 ? (
          <p className="text-sm text-muted-foreground">No calls yet.</p>
        ) : (
          <ul className="space-y-1 text-xs tabular-nums">
            {activity.map((a) => (
              <li key={a.id} className="flex items-center gap-2">
                <span className="w-28 shrink-0 text-muted-foreground">{fmt(a.createdAt)}</span>
                <span className="w-10 shrink-0 font-mono">{a.method}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
                  {a.path.replace("/api/muse/v1", "")}
                </span>
                <span
                  className={cn(
                    "shrink-0 font-mono",
                    a.status < 300
                      ? "text-emerald-600 dark:text-emerald-400"
                      : a.status === 429
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-destructive"
                  )}
                >
                  {a.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Dialog open={issued !== null} onOpenChange={(o) => !o && setIssued(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Copy this key now</DialogTitle>
            <DialogDescription>
              It won&apos;t be shown again. Lost it later? Use &quot;New key&quot; on this client.
            </DialogDescription>
          </DialogHeader>
          {issued && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-lg bg-muted/60 p-3 dark:bg-card/40">
                <code className="min-w-0 flex-1 break-all font-mono text-xs">{issued.token}</code>
                <CopyButton value={issued.token} label="Copy key" />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <CopyButton
                  value={buildSetupMessage(openApiUrl, issued.token, issued.label, houseName)}
                  label="Copy setup message"
                  icon="message"
                />
                <span className="text-xs text-muted-foreground">Ready to text the owner: link, key and steps.</span>
              </div>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                <li>In the client&apos;s Muse: Settings → Connectors → Add custom connector.</li>
                <li>Paste the OpenAPI URL, then the key (API key / Bearer token).</li>
                <li>Name it {houseName} and save.</li>
                <li>Ask MagBot to &quot;use {houseName} and tell me what I still need to do&quot;.</li>
              </ol>
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setIssued(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === "revoke" ? `Revoke "${confirm.key.name}"?` : `New key for "${confirm?.key.name}"?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === "revoke"
                ? "The client's Muse loses access immediately. This can't be undone."
                : "A new key is created now. The current key keeps working for 24 hours, then stops."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={runConfirm}>
              {confirm?.kind === "revoke" ? "Revoke key" : "Create new key"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );

  if (frame === "plain") return body;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
            <Bot className="h-4 w-4" />
          </span>
          <div>
            <CardTitle className="text-[17px]">Muse connector</CardTitle>
            <CardDescription>{DESCRIPTION}</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}

export function MuseConnectorCard({ projectId }: { projectId: string }) {
  return <MuseConnectorPanel projectId={projectId} frame="card" />;
}

/** Quick-access dialog used from the Projects table and the Clients table. */
export function MuseConnectorDialog({
  projectId,
  title,
  open,
  onOpenChange,
}: {
  projectId: string;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
              <Bot className="h-4 w-4" />
            </span>
            <div className="min-w-0 text-left">
              <DialogTitle className="truncate">MagBot connector · {title}</DialogTitle>
              <DialogDescription>{DESCRIPTION}</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        {open && <MuseConnectorPanel projectId={projectId} />}
      </DialogContent>
    </Dialog>
  );
}
