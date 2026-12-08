"use client";

// One-click copy of a client's standing report link, from the Clients table and the team board.
// Safari only lets the clipboard be written inside the click, so with ClipboardItem the write is
// started at once with a promise for the text; without it the text is written after the await.
import { useState } from "react";
import { toast } from "sonner";
import { Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getReportLinkUrl } from "@/actions/agency-workspace";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";

type LinkResult = { url: string; created: boolean } | { url: null; reason: "read-only" };
export type CopyOutcome = { status: "copied" } | { status: "read-only" } | { status: "manual"; url: string };

type ClipboardLike = { write?: (items: unknown[]) => Promise<void>; writeText?: (text: string) => Promise<void> };

/** The click logic, apart from React so it can be tested without a DOM. */
export async function copyReportLink(deps: {
  fetchLink: () => Promise<LinkResult>;
  clipboard: ClipboardLike | undefined;
  makeItem?: (blob: Promise<Blob>) => unknown;
}): Promise<CopyOutcome> {
  const { fetchLink, clipboard, makeItem } = deps;
  let result: LinkResult | null = null;
  const load = async () => (result ??= await fetchLink());

  if (clipboard?.write && makeItem) {
    const blob = load().then((r) => {
      if (!r.url) throw new Error("read-only");
      return new Blob([r.url], { type: "text/plain" });
    });
    try {
      await clipboard.write([makeItem(blob)]);
      return { status: "copied" };
    } catch {
      const r = await load();
      if (!r.url) return { status: "read-only" };
      return { status: "manual", url: r.url };
    }
  }

  const r = await load();
  if (!r.url) return { status: "read-only" };
  try {
    if (!clipboard?.writeText) throw new Error("no clipboard");
    await clipboard.writeText(r.url);
    return { status: "copied" };
  } catch {
    return { status: "manual", url: r.url };
  }
}

export function CopyReportLinkButton({
  clientAccountId,
  scope,
  businessName,
}: {
  clientAccountId: string;
  scope: "portal" | "team";
  businessName: string;
}) {
  const [busy, setBusy] = useState(false);
  const [manualUrl, setManualUrl] = useState<string | null>(null);

  async function onClick() {
    if (busy) return;
    setBusy(true);
    try {
      const Item = typeof ClipboardItem !== "undefined" ? ClipboardItem : undefined;
      const outcome = await copyReportLink({
        fetchLink: () => getReportLinkUrl(clientAccountId, scope),
        clipboard: typeof navigator !== "undefined" ? (navigator.clipboard as unknown as ClipboardLike) : undefined,
        makeItem: Item ? (blob) => new Item({ "text/plain": blob }) : undefined,
      });
      if (outcome.status === "copied") toast.success("Report link copied");
      else if (outcome.status === "read-only") toast(`No report link yet. ${TEAM_READ_ONLY}`);
      else setManualUrl(outcome.url);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't get the report link.");
    } finally {
      setBusy(false);
    }
  }

  async function copyFromDialog() {
    if (!manualUrl) return;
    try {
      await navigator.clipboard.writeText(manualUrl);
      toast.success("Report link copied");
      setManualUrl(null);
    } catch {
      toast.error("Couldn't copy. Select the link and copy it by hand.");
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onClick}
        disabled={busy}
        aria-label={`Copy report link for ${businessName}`}
        title="Copy report link"
        className="h-[44px] w-[44px] rounded-full text-muted-foreground hover:text-foreground"
      >
        <Link2 className="h-4 w-4" />
      </Button>
      <Dialog open={manualUrl !== null} onOpenChange={(o) => !o && setManualUrl(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Report link</DialogTitle>
            <DialogDescription>Your browser blocked copying. Select the link and copy it.</DialogDescription>
          </DialogHeader>
          <Input readOnly autoFocus value={manualUrl ?? ""} onFocus={(e) => e.currentTarget.select()} aria-label="Report link" className="min-h-[44px]" />
          <DialogFooter>
            <Button className="min-h-[44px]" onClick={copyFromDialog}>
              Copy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
