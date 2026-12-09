"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Copy, Link2, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { rotateAgencyIntakeLink, setAgencyIntakeOfferings } from "@/actions/intake";
import { rotatePortalIntakeLink, setPortalIntakeOfferings } from "@/actions/portal-agency-settings";

export function IntakeLinkCard({
  agencyId,
  linkCreatedAt,
  options,
  selected,
  host = "team",
  readOnly = false,
}: {
  agencyId: string;
  host?: "team" | "portal";
  readOnly?: boolean;
  linkCreatedAt: string | null;
  options: { id: string; label: string }[];
  selected: string[];
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>(selected);
  const [pending, startTransition] = useTransition();

  function rotate() {
    if (linkCreatedAt && !confirm("Make a new link? The current one stops working.")) return;
    startTransition(async () => {
      const r = host === "portal" ? await rotatePortalIntakeLink() : await rotateAgencyIntakeLink(agencyId);
      if (r.ok) setUrl(r.url);
      else toast.error(r.error);
    });
  }

  function toggle(id: string, on: boolean) {
    const next = on ? [...picked, id] : picked.filter((p) => p !== id);
    setPicked(next);
    startTransition(async () => {
      const r = host === "portal" ? await setPortalIntakeOfferings(next) : await setAgencyIntakeOfferings(agencyId, next);
      if (!r.ok) toast.error(r.error);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Link2 className="h-4 w-4 text-primary" />
          Intake form
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          A public link the agency fills in or forwards to a client. Submissions wait in the queue for review.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div>
          {url ? (
            <div className="flex flex-col gap-2">
              <p className="text-xs font-medium text-amber-600 dark:text-amber-400">Copy it now: the link is shown only once.</p>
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
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {linkCreatedAt ? `Link created ${new Date(linkCreatedAt).toLocaleDateString()}.` : "No link yet."}
            </p>
          )}
          <Button size="sm" className="mt-3" variant={linkCreatedAt ? "outline" : "default"} onClick={rotate} disabled={pending || readOnly}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            {linkCreatedAt ? "Make a new link" : "Create link"}
          </Button>
        </div>

        <div>
          <p className="text-sm font-medium text-foreground">Services on the form</p>
          <p className="text-xs text-muted-foreground">With none ticked, the form asks only the business basics.</p>
          <div className="mt-2 grid max-h-64 gap-2 overflow-auto pr-1 sm:grid-cols-2">
            {options.map((o) => (
              <label key={o.id} className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                <Checkbox disabled={readOnly} checked={picked.includes(o.id)} onCheckedChange={(c) => toggle(o.id, c === true)} />
                {o.label}
              </label>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
