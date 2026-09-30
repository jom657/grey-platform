"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Eye, EyeOff, Copy, Loader2 } from "lucide-react";

type RevealResult = { ok: true; password: string } | { ok: false; error: string };

/** Masked password with Reveal (audited server call), shown for 30 s, then re-masked. */
export function RevealButton({ reveal }: { reveal: () => Promise<RevealResult> }) {
  const [shown, setShown] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (shown === null) return;
    const t = setTimeout(() => setShown(null), 30_000);
    return () => clearTimeout(t);
  }, [shown]);

  return (
    <span className="inline-flex items-center gap-1.5 min-w-0">
      <span className="font-mono text-[12px] truncate max-w-[180px]">{shown ?? "••••••••"}</span>
      {shown === null ? (
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await reveal();
              if (r.ok) setShown(r.password);
              else toast.error(r.error);
            })
          }
          title="Reveal (logged)"
          aria-label="Reveal password"
          className="text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
      ) : (
        <>
          <button type="button" onClick={() => setShown(null)} title="Hide" aria-label="Hide password" className="text-muted-foreground hover:text-foreground">
            <EyeOff className="h-3.5 w-3.5" />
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
            <Copy className="h-3.5 w-3.5" />
          </button>
        </>
      )}
    </span>
  );
}
