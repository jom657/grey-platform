"use client";

// One client's Business Profile settings in a side sheet: review settings (SettingsTab) and post
// settings (PostSettings). A team ADMIN / MANAGER (host "team") saves through the team actions, so
// team-only fields (the Drive photo folder) show and save; everyone else saves through the portal
// actions, which accept only the agency's fields.
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { getPortalGbpSettings, learnPortalGbpVoice, savePortalGbpSettings } from "@/actions/portal-tools/gbp";
import { updateGbpConfig } from "@/actions/gbp";
import { learnGbpReplyVoice } from "@/actions/gbp-voice";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";
import { portalErrorText } from "@/lib/tool-pages/types";
import type { GbpConfigInput } from "@/lib/gbp/config";
import type { GbpAutomationConfig } from "@prisma/client";
import { SettingsTab, type GbpSettingsActions } from "./SettingsTab";
import { PostSettings } from "./PostSettings";
import type { GbpHost } from "./gbp-ui";

const teamActions: GbpSettingsActions = {
  save: async (clientId: string, patch: Partial<GbpConfigInput>) => {
    try {
      await updateGbpConfig(clientId, patch);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Couldn't save" };
    }
  },
  learnVoice: learnGbpReplyVoice,
};

const portalActions: GbpSettingsActions = {
  save: savePortalGbpSettings,
  learnVoice: learnPortalGbpVoice,
};

export function GbpClientSettingsSheet({ client, onClose, host, readOnly }: {
  client: { id: string; businessName: string } | null;
  onClose: () => void;
  host: GbpHost;
  readOnly: boolean;
}) {
  const router = useRouter();
  // The loaded settings, tagged with the client they belong to; anything else means still loading.
  const [loaded, setLoaded] = useState<{ id: string; config: GbpAutomationConfig | null; error: string | null } | null>(null);
  const [, start] = useTransition();
  const clientId = client?.id ?? null;

  useEffect(() => {
    if (!clientId) return;
    let live = true;
    start(async () => {
      try {
        const config = await getPortalGbpSettings(clientId);
        if (live) setLoaded({ id: clientId, config, error: null });
      } catch {
        if (live) setLoaded({ id: clientId, config: null, error: portalErrorText("other") });
      }
    });
    return () => {
      live = false;
    };
  }, [clientId]);

  const current = loaded && loaded.id === clientId ? loaded : null;
  const config = current ? current.config : undefined;
  const error = current?.error ?? null;

  const actions = host === "team" ? teamActions : portalActions;

  return (
    <Sheet open={!!client} onOpenChange={(open) => {
      if (open) return;
      setLoaded(null); // the next open reads fresh settings
      onClose();
    }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{client?.businessName ?? "Settings"}</SheetTitle>
          <SheetDescription>{readOnly ? TEAM_READ_ONLY : "Business Profile settings for this client."}</SheetDescription>
        </SheetHeader>
        <div className="space-y-6 px-4 pb-6">
          {error ? (
            <p role="alert" className="text-sm text-destructive">{error}</p>
          ) : config === undefined ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : config === null || !clientId ? (
            <p className="text-sm text-muted-foreground">This client doesn&apos;t use Business Profile yet. Add it with Add clients.</p>
          ) : (
            <>
              <SettingsTab key={`s-${config.id}-${String(config.updatedAt)}`} clientId={clientId} config={config} actions={actions} host={host} readOnly={readOnly} onSaved={() => router.refresh()} />
              <PostSettings key={`p-${config.id}-${String(config.updatedAt)}`} clientId={clientId} config={config} actions={actions} host={host} readOnly={readOnly} onSaved={() => router.refresh()} />
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
