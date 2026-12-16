"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, KeyRound, Plus } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createTeamAgentKey, revokeTeamAgentKey } from "@/actions/team-agent-keys";
import { SectionHeader } from "./SectionHeader";

const FAILED = "Something went wrong. Please try again.";

export interface TeamKeyRow {
  id: string;
  name: string;
  agencyIds: string[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

function fmt(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/**
 * While a created key is showing, the dialog can be closed only with Done: an outside click, Escape
 * and the corner X do nothing, so the key (shown once) can't be lost by a stray click.
 */
export function newKeyDialogLock(keyShowing: boolean, close: () => void) {
  const block = (e: { preventDefault: () => void }) => {
    if (keyShowing) e.preventDefault();
  };
  return {
    onOpenChange: (open: boolean) => {
      if (!open && !keyShowing) close();
    },
    content: {
      showCloseButton: !keyShowing,
      onEscapeKeyDown: block,
      onPointerDownOutside: block,
      onInteractOutside: block,
    },
  };
}

/**
 * Keys our own agents use to work on any agency's clients (ADMIN only; the actions check the role
 * again). A new key is shown once, in the dialog, and never again.
 */
export function TeamAgentKeysCard({ keys, agencies }: { keys: TeamKeyRow[]; agencies: { id: string; name: string }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [newOpen, setNewOpen] = useState(false);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [created, setCreated] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<TeamKeyRow | null>(null);

  const agencyName = new Map(agencies.map((a) => [a.id, a.name]));
  const newLock = newKeyDialogLock(created !== null, closeNew);

  function openNew() {
    setName("");
    setPicked([]);
    setCreated(null);
    setNewOpen(true);
  }
  function closeNew() {
    // Drop the key from memory as soon as the dialog closes.
    setNewOpen(false);
    setCreated(null);
  }
  function create() {
    start(async () => {
      try {
        const res = await createTeamAgentKey(name, picked);
        if (!res.ok) {
          toast.error(res.error);
          return;
        }
        setCreated(res.key);
        router.refresh();
      } catch {
        toast.error(FAILED);
      }
    });
  }
  function revoke(row: TeamKeyRow) {
    setRevoking(null);
    start(async () => {
      try {
        const res = await revokeTeamAgentKey(row.id);
        if (!res.ok) {
          toast.error(res.error);
          return;
        }
        toast.success(`Revoked ${row.name}.`);
        router.refresh();
      } catch {
        toast.error(FAILED);
      }
    });
  }
  async function copy() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created);
      toast.success("Key copied.");
    } catch {
      toast.error("Couldn't copy. Select the key and copy it by hand.");
    }
  }

  return (
    <Card className="overflow-hidden p-0">
      <SectionHeader
        icon={KeyRound}
        title="Team agent keys"
        subtitle="Keys our own agents use to work on any agency's clients. Never share one with an agency."
        action={
          <Button size="sm" onClick={openNew} disabled={pending}>
            <Plus className="mr-1 h-3.5 w-3.5" />
            New key
          </Button>
        }
      />
      {keys.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">No keys yet.</p>
      ) : (
        <ul className="divide-y divide-border/50">
          {keys.map((k) => (
            <li key={k.id} className="flex items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 truncate text-sm font-medium text-foreground">
                  {k.name}
                  {k.revokedAt && <Badge variant="secondary">Revoked {fmt(k.revokedAt)}</Badge>}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {k.agencyIds.length === 0
                    ? "All agencies"
                    : k.agencyIds.map((id) => agencyName.get(id) ?? "Deleted agency").join(", ")}
                  {" · "}
                  {k.lastUsedAt ? `Last used ${fmt(k.lastUsedAt)}` : "Never used"}
                </p>
              </div>
              {!k.revokedAt && (
                <Button size="sm" variant="outline" disabled={pending} onClick={() => setRevoking(k)}>
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog open={newOpen} onOpenChange={newLock.onOpenChange}>
        <DialogContent {...newLock.content}>
          {created ? (
            <>
              <DialogHeader>
                <DialogTitle>Key created</DialogTitle>
                <DialogDescription>You won&apos;t see this again. Copy it now and store it with the agent.</DialogDescription>
              </DialogHeader>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 break-all rounded-md border border-border bg-muted px-3 py-2 text-xs text-foreground">
                  {created}
                </code>
                <Button type="button" size="sm" variant="outline" onClick={copy}>
                  <Copy className="mr-1 h-3.5 w-3.5" />
                  Copy
                </Button>
              </div>
              <DialogFooter>
                <Button onClick={closeNew}>Done</Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>New team agent key</DialogTitle>
                <DialogDescription>Leave every agency unticked for a key that works on all of them.</DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="team-key-name">Name</Label>
                  <Input
                    id="team-key-name"
                    value={name}
                    maxLength={80}
                    placeholder="Discord SEO agent"
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Agencies (optional)</Label>
                  <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-border p-2">
                    {agencies.map((a) => (
                      <li key={a.id} className="flex items-center gap-2">
                        <Checkbox
                          id={`team-key-agency-${a.id}`}
                          checked={picked.includes(a.id)}
                          onCheckedChange={(v) =>
                            setPicked((p) => (v === true ? [...p, a.id] : p.filter((x) => x !== a.id)))
                          }
                        />
                        <label htmlFor={`team-key-agency-${a.id}`} className="text-sm text-foreground">
                          {a.name}
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={closeNew} disabled={pending}>
                  Cancel
                </Button>
                <Button onClick={create} disabled={pending || name.trim().length === 0}>
                  {pending ? "Creating..." : "Create key"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={revoking !== null} onOpenChange={(o) => !o && setRevoking(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke {revoking?.name}?</DialogTitle>
            <DialogDescription>The agent using this key stops working straight away. This can&apos;t be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevoking(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => revoking && revoke(revoking)}>
              Revoke
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
