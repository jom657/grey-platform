"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Copy, ExternalLink, Link2, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { rotateAgencyIntakeLink } from "@/actions/intake";
import { rotatePortalIntakeLink } from "@/actions/portal-agency-settings";

export function IntakeLinkCard({
  agencyId,
  currentUrl,
  linkCreatedAt,
  host = "team",
  readOnly = false,
}: {
  agencyId: string;
  /** The link now, or null when there is none or it can't be shown (made before links were kept). */
  currentUrl: string | null;
  host?: "team" | "portal";
  readOnly?: boolean;
  linkCreatedAt: string | null;
}) {
  const [newUrl, setNewUrl] = useState<string | null>(null);
  const url = newUrl ?? currentUrl;
  const hasLink = url !== null || linkCreatedAt !== null;
  const [pending, startTransition] = useTransition();

  function rotate() {
    if (hasLink && !confirm("Make a new link? The current one stops working.")) return;
    startTransition(async () => {
      const r = host === "portal" ? await rotatePortalIntakeLink() : await rotateAgencyIntakeLink(agencyId);
      if (r.ok) setNewUrl(r.url);
      else toast.error(r.error);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Link2 className="h-4 w-4 text-primary" />
          Start form link
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Send this link to a new client to fill in. What they send waits in the queue for review.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div>
          {url ? (
            <div className="flex gap-2">
              <code className="min-w-0 flex-1 truncate rounded-lg bg-muted px-2.5 py-2 text-xs text-foreground">{url}</code>
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigator.clipboard.writeText(url).then(() => toast.success("Copied"))}
              >
                <Copy className="h-4 w-4" />
                Copy
              </Button>
              <Button size="sm" variant="outline" asChild>
                <a href={url} target="_blank" rel="noreferrer">
                  <ExternalLink className="h-4 w-4" />
                  Open
                </a>
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {linkCreatedAt ? `Link created ${new Date(linkCreatedAt).toLocaleDateString()}. It still works, but it can't be shown here. Make a new link to see and copy it any time.` : "No link yet."}
            </p>
          )}
          <Button size="sm" className="mt-3" variant={hasLink ? "outline" : "default"} onClick={rotate} disabled={pending || readOnly}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            {hasLink ? "Make a new link" : "Create link"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
