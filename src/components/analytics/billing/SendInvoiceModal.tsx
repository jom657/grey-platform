"use client";

import { useState, useTransition } from "react";
import { Plus, Trash2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { sendClientInvoice } from "@/actions/stripe";

type Line = { description: string; amount: string };

export function SendInvoiceModal({
  clientAccountId,
  clientName,
}: {
  clientAccountId: string;
  clientName: string;
}) {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<Line[]>([{ description: "", amount: "" }]);
  const [days, setDays] = useState("7");
  const [memo, setMemo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sentUrl, setSentUrl] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  const submit = () => {
    setError(null);
    const lineItems = lines.map((l) => ({
      description: l.description.trim(),
      amountCents: Math.round(parseFloat(l.amount || "0") * 100),
    }));
    startTransition(async () => {
      try {
        const res = await sendClientInvoice(clientAccountId, lineItems, {
          daysUntilDue: parseInt(days, 10) || 7,
          memo: memo.trim() || undefined,
        });
        setSentUrl(res.hostedInvoiceUrl ?? "");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to send invoice.");
      }
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) {
          setSentUrl(null);
          setError(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" className="gap-1.5">
          <Send className="h-3.5 w-3.5" /> Send invoice
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Send invoice · {clientName}</DialogTitle>
        </DialogHeader>

        {sentUrl !== null ? (
          <div className="py-4 text-[13px]">
            <p className="text-emerald-400 font-medium">Invoice sent.</p>
            {sentUrl && (
              <a
                href={sentUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-block text-primary hover:underline"
              >
                Open hosted invoice ↗
              </a>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-2">
              {lines.map((l, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    value={l.description}
                    onChange={(e) => setLine(i, { description: e.target.value })}
                    placeholder="Description (e.g. SEO — July)"
                    className="flex-1 rounded-lg border border-border/60 bg-card/50 px-3 h-9 text-[13px] outline-none focus:border-primary/50"
                  />
                  <input
                    value={l.amount}
                    onChange={(e) => setLine(i, { amount: e.target.value })}
                    placeholder="0.00"
                    inputMode="decimal"
                    className="w-24 rounded-lg border border-border/60 bg-card/50 px-3 h-9 text-[13px] text-right tabular-nums outline-none focus:border-primary/50"
                  />
                  {lines.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setLines((p) => p.filter((_, idx) => idx !== i))}
                      className="text-muted-foreground hover:text-rose-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
              <button
                type="button"
                onClick={() => setLines((p) => [...p, { description: "", amount: "" }])}
                className="inline-flex items-center gap-1 text-[12px] text-primary hover:underline w-fit"
              >
                <Plus className="h-3.5 w-3.5" /> Add line
              </button>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-[12px] text-muted-foreground">Due in</label>
              <input
                value={days}
                onChange={(e) => setDays(e.target.value)}
                inputMode="numeric"
                className="w-16 rounded-lg border border-border/60 bg-card/50 px-2 h-8 text-[13px] text-right tabular-nums outline-none focus:border-primary/50"
              />
              <span className="text-[12px] text-muted-foreground">days</span>
            </div>

            <textarea
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="Memo (optional)"
              rows={2}
              className="rounded-lg border border-border/60 bg-card/50 px-3 py-2 text-[13px] outline-none focus:border-primary/50 resize-none"
            />

            {error && <p className="text-[12.5px] text-rose-400">{error}</p>}

            <Button onClick={submit} disabled={pending} className="gap-1.5">
              <Send className="h-3.5 w-3.5" /> {pending ? "Sending…" : "Send invoice"}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
