"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Eye, EyeOff, Copy, Loader2, Lock, ExternalLink } from "lucide-react";
import { Input } from "@/components/ui/input";
import { revealRowPassword } from "@/actions/vault";

const SHOW_MS = 30_000;

/**
 * Password cell for credential tables. Passwords never arrive with the page:
 * "Reveal" asks the server (audited, rate-limited) and shows the value for 30 s.
 */
export function CredentialPasswordCell({
  projectId,
  sectionKey,
  row,
  editing,
  value,
  onChange,
  webUrl,
}: {
  projectId: string;
  sectionKey: string;
  row: Record<string, string>;
  editing: boolean;
  value: string;
  onChange: (v: string) => void;
  webUrl: string | null;
}) {
  const [shown, setShown] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const vaulted = !!row.vaultItemId;
  const hasSecret = row.passwordSet === "1" || vaulted;

  useEffect(() => {
    if (shown === null) return;
    const t = setTimeout(() => setShown(null), SHOW_MS);
    return () => clearTimeout(t);
  }, [shown]);

  if (editing) {
    return (
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={hasSecret ? "Leave blank to keep" : "Password"}
        autoComplete="new-password"
        type="password"
        className="h-7 text-xs px-1.5"
      />
    );
  }
  if (!hasSecret) return <span className="text-xs text-muted-foreground">—</span>;

  function reveal() {
    start(async () => {
      const r = await revealRowPassword(projectId, sectionKey, row._id);
      if (r.ok) setShown(r.password);
      else toast.error(r.error);
    });
  }

  return (
    <div className="flex items-center gap-1 min-w-0">
      {vaulted && (
        <Lock className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Stored in Vaultwarden">
          <title>Stored in Vaultwarden</title>
        </Lock>
      )}
      <span className="text-xs font-mono truncate">{shown ?? "••••••••"}</span>
      {shown === null ? (
        <button
          type="button"
          onClick={reveal}
          disabled={pending}
          title="Reveal (logged)"
          aria-label="Reveal password"
          className="text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Eye className="h-3 w-3" />}
        </button>
      ) : (
        <>
          <button type="button" onClick={() => setShown(null)} title="Hide" aria-label="Hide password" className="text-muted-foreground hover:text-foreground">
            <EyeOff className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(shown);
              toast.success("Copied");
            }}
            title="Copy"
            aria-label="Copy password"
            className="text-muted-foreground hover:text-foreground"
          >
            <Copy className="h-3 w-3" />
          </button>
        </>
      )}
      {vaulted && webUrl && (
        <a
          href={`${webUrl}/#/vault?itemId=${encodeURIComponent(row.vaultItemId)}`}
          target="_blank"
          rel="noreferrer"
          title="Open in Vaultwarden"
          aria-label="Open in Vaultwarden"
          className="text-muted-foreground hover:text-foreground"
        >
          <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </div>
  );
}
