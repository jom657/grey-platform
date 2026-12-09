"use client";

import { useEffect, useRef, useState, useTransition, type ComponentType } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Check,
  CircleAlert,
  Copy,
  FolderOpen,
  Link2,
  Mail,
  MapPin,
  Megaphone,
  MessageCircle,
  PhoneCall,
  ScanSearch,
  Share2,
  Trash2,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  cancelAgencySignInLink,
  createAgencyReportingSignInLink,
  createAgencySignInLink,
  deleteAgency,
  disconnectAgencyService,
  saveCallrailConnection,
  saveLsaPortalConnection,
  saveWhatsappConnection,
  setWhatsappMode,
  updateAgency,
  type AgencyDetail,
} from "@/actions/agencies";
import { startReportingLogin } from "@/actions/agency-workspace";
import { updatePortalAgencySettings } from "@/actions/portal-agency-settings";
import { disconnectPortalService, savePortalCallrail, savePortalWhatsapp } from "@/actions/portal-agency-accounts";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";
import {
  agencyMayConnect,
  isSignInLinkService,
  type AgencyService,
} from "@/lib/agencies/constants";
import { cn } from "@/lib/utils";
import { SectionHeader } from "./SectionHeader";

/**
 * Where the accounts card is shown: the team's agency page (every control), or the agency's own
 * portal Settings (no LSA portal session, no sign-in links, WhatsApp mode read-only, no raw
 * errors, grey services read "Managed by your account manager").
 */
export type AccountsHost = "team" | "portal";

/** One login, as either host loads it. The portal's copy never carries error text or link details. */
export type AccountConnection = {
  service: string;
  label: string | null;
  status: string;
  reconnectNeeded: boolean;
  webhookUrl: string | null;
  lastError?: string | null;
  connectedViaLinkAt?: string | null;
};
type Connection = AccountConnection;
type OpenLink = AgencyDetail["openLinks"][number];

/** What the accounts card reads. The team passes its AgencyDetail; the portal its own loader's data. */
export type AccountsAgency = {
  id: string;
  connections: AccountConnection[];
  onPlatform: string[];
  whatsappMode: "READ_ONLY" | "FULL" | null;
  openLinks?: OpenLink[];
  /** The portal's copy has no `error` text (allow-listed in loadPortalAccounts). */
  leadProblems?: LeadProblem[];
};

type Result = { ok: true } | { ok: false; error: string };

export type LeadProblem = {
  id: string;
  status: string;
  error?: string | null;
  callStartedAt: Date | string;
  clientAccount: { businessName: string };
};

/** What the agency reads for a lead that didn't reach the group (no raw error, no caller details). */
export function portalLeadStatus(status: string): string {
  if (status === "PENDING") return "Waiting to send";
  if (status === "SKIPPED") return "Not sent";
  return "Couldn't be sent";
}
/**
 * "platform": no login of its own, running on the platform grey account (GBP, Gmail, Drive).
 * "reconnect": a Google login made on an older OAuth client (not the platform's); nothing uses it.
 */
type ConnectionState = "connected" | "broken" | "reconnect" | "off" | "platform";

type ServiceRow = {
  service: AgencyService;
  title: string;
  usedFor: string;
  icon: ComponentType<{ className?: string }>;
  /** Only the services that connect with a pasted key; the rest sign in with Google. */
  secretLabel?: string;
  webhookHint?: string;
  save?: (agencyId: string, secret: string) => Promise<Result>;
  /** The portal's save (agency from the session). A row without one is team-only. */
  portalSave?: (secret: string) => Promise<Result>;
  portalWebhookHint?: string;
  /** Services that sign in somewhere other than Google (Meta): the connect route. */
  connectHref?: (agencyId: string) => string;
  connectLabel?: string;
};

// Google logins first (the Analytics and Search Console row sits above them), then Meta and
// the LSA portal session, then WhatsApp and CallRail.
const SERVICES: ServiceRow[] = [
  {
    service: "GOOGLE_GBP",
    title: "Google Business Profile login",
    usedFor: "Posts, reviews and photos.",
    icon: MapPin,
  },
  {
    service: "GOOGLE_ADS",
    title: "Google Ads manager account",
    usedFor: "LSA leads and auto-replies.",
    icon: Megaphone,
  },
  {
    service: "GOOGLE_GMAIL",
    title: "Gmail",
    usedFor: "Used for email to this agency's clients, in its name, once client email is turned on.",
    icon: Mail,
  },
  {
    service: "GOOGLE_DRIVE",
    title: "Google Drive",
    usedFor: "Client files, photos, recordings and videos.",
    icon: FolderOpen,
  },
  {
    service: "META",
    title: "Meta (Facebook and Instagram)",
    usedFor: "The agency's own Facebook login, for its clients' Pages and Instagram accounts.",
    icon: Share2,
    connectHref: (agencyId) => `/api/integrations/meta/agency/connect?agencyId=${encodeURIComponent(agencyId)}`,
    connectLabel: "Sign in with Facebook",
  },
  {
    service: "LSA_PORTAL",
    title: "LSA portal session",
    usedFor: "Pushes Booked and Archived into Google's LSA dashboard.",
    icon: ScanSearch,
    secretLabel: "Sidecar session name",
    save: saveLsaPortalConnection,
  },
  {
    service: "WHATSAPP",
    title: "WhatsApp number",
    usedFor: "Sends call leads to client groups. Use the number already in those groups.",
    icon: MessageCircle,
    secretLabel: "Whapi channel token",
    webhookHint: "Paste this into the agency's Whapi channel so group messages reach the app.",
    portalWebhookHint: "Paste this into your Whapi channel so group messages reach the app.",
    save: saveWhatsappConnection,
    portalSave: savePortalWhatsapp,
  },
  {
    service: "CALLRAIL",
    title: "CallRail",
    usedFor: "Brings in the calls that become leads.",
    icon: PhoneCall,
    secretLabel: "CallRail API key",
    webhookHint: "Paste this into the agency's CallRail account so new calls reach the app.",
    portalWebhookHint: "Paste this into your CallRail account so new calls reach the app.",
    save: saveCallrailConnection,
    portalSave: savePortalCallrail,
  },
];

/** The rows each host shows: the portal drops the LSA portal session (the team sets it up). */
export function accountRowsFor(host: AccountsHost): ServiceRow[] {
  return host === "portal" ? SERVICES.filter((r) => r.service !== "LSA_PORTAL") : SERVICES;
}

/** The team-only controls and details, by host. */
export function rowControls(host: AccountsHost) {
  const team = host === "team";
  return { signInLink: team, whatsappModeToggle: team, rawError: team, leadErrors: team };
}


const GOOGLE_RESULT: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Google login connected." },
  error: { ok: false, text: "Google sign-in didn't finish, so nothing was saved. Try again." },
  not_configured: { ok: false, text: "Google sign-in isn't set up in this environment (platform Google client)." },
  missing_scope: { ok: false, text: "A box was unticked on Google's screen, so nothing was saved. Connect again and tick every box." },
};

const META_RESULT: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Facebook login connected." },
  error: { ok: false, text: "Facebook sign-in didn't finish, so nothing was saved. Try again." },
  not_configured: { ok: false, text: "Facebook sign-in isn't set up in this environment (platform Meta app)." },
};

const PORTAL_NOT_CONFIGURED = { ok: false, text: "This sign-in isn't available right now. Contact your account manager." };

function connectResult(params: URLSearchParams, host: AccountsHost): { ok: boolean; text: string } | undefined {
  const google = params.get("google") ?? "";
  const meta = params.get("meta") ?? "";
  if (host === "portal" && (google === "not_configured" || meta === "not_configured")) return PORTAL_NOT_CONFIGURED;
  return GOOGLE_RESULT[google] ?? META_RESULT[meta];
}

function ConnectResultBanner({ result }: { result: { ok: boolean; text: string } | undefined }) {
  if (!result) return null;
  return (
    <div
      role="status"
      className={cn(
        "flex items-center gap-2 rounded-xl px-4 py-3 text-sm ring-1 ring-inset",
        result.ok
          ? "bg-emerald-500/10 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300"
          : "bg-rose-500/10 text-rose-600 ring-rose-500/25 dark:text-rose-300",
      )}
    >
      {result.ok ? <Check className="h-4 w-4 shrink-0" /> : <CircleAlert className="h-4 w-4 shrink-0" />}
      {result.text}
    </div>
  );
}

function stateOf(connection: Connection | undefined, onPlatform = false): ConnectionState {
  if (!connection) return onPlatform ? "platform" : "off";
  if (connection.status === "BROKEN") return "broken";
  return connection.reconnectNeeded ? "reconnect" : "connected";
}

function CopyUrl({ url, label = "Webhook URL" }: { url: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex items-center gap-2">
      <Input readOnly value={url} className="h-8 min-w-0 font-mono text-xs" aria-label={label} />
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="shrink-0"
        onClick={async () => {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

const STATE_CHIP: Record<ConnectionState, { label: string; chip: string; dot: string }> = {
  connected: {
    label: "Connected",
    chip: "bg-emerald-500/12 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300",
    dot: "bg-emerald-500",
  },
  broken: {
    label: "Needs reconnecting",
    chip: "bg-rose-500/12 text-rose-600 ring-rose-500/25 dark:text-rose-300",
    dot: "bg-rose-500",
  },
  reconnect: {
    label: "Reconnect needed",
    chip: "bg-amber-500/12 text-amber-700 ring-amber-500/25 dark:text-amber-300",
    dot: "bg-amber-500",
  },
  off: {
    label: "Not connected",
    chip: "bg-muted text-muted-foreground ring-border",
    dot: "bg-muted-foreground/50",
  },
  platform: {
    label: "Platform account",
    chip: "bg-sky-500/12 text-sky-700 ring-sky-500/25 dark:text-sky-300",
    dot: "bg-sky-500",
  },
};

function StatusChip({ state, host = "team" }: { state: ConnectionState; host?: AccountsHost }) {
  const s = STATE_CHIP[state];
  const label = host === "portal" && state === "platform" ? "Managed by your account manager" : s.label;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium leading-none ring-1 ring-inset",
        s.chip,
      )}
    >
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", s.dot)} />
      {label}
    </span>
  );
}

const ICON_BY_STATE: Record<ConnectionState, string> = {
  connected: "bg-emerald-500/12 text-emerald-600 ring-emerald-500/25 dark:text-emerald-300",
  broken: "bg-rose-500/12 text-rose-600 ring-rose-500/25 dark:text-rose-300",
  reconnect: "bg-amber-500/12 text-amber-600 ring-amber-500/25 dark:text-amber-300",
  off: "bg-muted text-muted-foreground ring-border",
  platform: "bg-sky-500/12 text-sky-600 ring-sky-500/25 dark:text-sky-300",
};

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** Scrolls the row named by `?focus=` into view once (the Clients page links here). */
function useFocusScroll(focused: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focused]);
  return ref;
}

const FOCUS_RING = "bg-primary/5 ring-1 ring-inset ring-primary/30";

function ServiceCard({
  agencyId,
  row,
  connection,
  openLink,
  onPlatform = false,
  whatsappMode = null,
  blockedReason = null,
  host = "team",
  focused = false,
  readOnly = false,
}: {
  agencyId: string;
  row: ServiceRow;
  connection: Connection | undefined;
  openLink: OpenLink | undefined;
  onPlatform?: boolean;
  whatsappMode?: "READ_ONLY" | "FULL" | null;
  /** Set when this agency can't connect this login at all (the card is shown disabled with the reason). */
  blockedReason?: string | null;
  host?: AccountsHost;
  focused?: boolean;
  /** A team MEMBER in the portal: sees the rows, changes nothing. */
  readOnly?: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [secret, setSecret] = useState("");
  const [managerId, setManagerId] = useState("");
  const [newLink, setNewLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ref = useFocusScroll(focused);
  const portal = host === "portal";
  const controls = rowControls(host);
  const state = stateOf(connection, onPlatform);
  const usesGoogle = !row.save && !row.connectHref;
  const Icon = row.icon;
  const connectHref = row.connectHref
    ? `${row.connectHref(agencyId)}${portal ? "&host=portal" : ""}`
    : null;

  function connect(e: React.FormEvent) {
    e.preventDefault();
    const save = portal ? row.portalSave : row.save ? (s: string) => row.save!(agencyId, s) : undefined;
    if (!save) return;
    setError(null);
    start(async () => {
      const r = await save(secret);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setSecret("");
      setEditing(false);
      router.refresh();
    });
  }

  function changeMode(mode: "READ_ONLY" | "FULL") {
    setError(null);
    start(async () => {
      const r = await setWhatsappMode(agencyId, mode);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(mode === "FULL" ? "The team now runs this number" : "This number is read only now");
      router.refresh();
    });
  }

  function makeLink() {
    if (row.service !== "GOOGLE_GBP" && row.service !== "GOOGLE_ADS") return;
    const service = row.service;
    setError(null);
    start(async () => {
      const r = await createAgencySignInLink(agencyId, service, managerId);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setNewLink({ url: r.url, expiresAt: r.expiresAt });
      router.refresh();
    });
  }

  function cancelLink(linkId: string) {
    start(async () => {
      await cancelAgencySignInLink(agencyId, linkId);
      setNewLink(null);
      router.refresh();
    });
  }

  function disconnect() {
    if (!window.confirm(`Disconnect ${row.title}? Work that needs it stops until you reconnect.`)) return;
    start(async () => {
      const r = portal ? await disconnectPortalService(row.service) : await disconnectAgencyService(agencyId, row.service);
      if (!r.ok) toast.error(r.error);
      router.refresh();
    });
  }

  const actionLabel = editing
    ? "Cancel"
    : state === "off" || state === "platform"
      ? "Connect"
      : state === "broken" || state === "reconnect" || usesGoogle || row.connectHref
        ? "Reconnect"
        : "Replace key";
  const ownWords = portal
    ? "Sign in with your agency's own login, never another agency's."
    : "Sign in here with this agency's own login, never another agency's.";

  return (
    <div
      ref={ref}
      id={`account-${row.service}`}
      data-focused={focused ? "true" : undefined}
      className={cn("scroll-mt-6 border-b border-border/40 px-5 py-4 transition-colors last:border-0", focused && FOCUS_RING)}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset transition-colors",
            ICON_BY_STATE[state],
          )}
        >
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-[220px] flex-1 basis-0">
          <p className="text-[13.5px] font-semibold leading-tight">{row.title}</p>
          <p className="mt-1 text-xs leading-snug text-muted-foreground">
            {row.usedFor}
          </p>
          {blockedReason && <p className="mt-1 text-xs text-muted-foreground">{blockedReason}</p>}
          {connection?.label && <p className="mt-1 text-xs font-medium">{connection.label}</p>}
          {row.service === "WHATSAPP" && connection && whatsappMode && (
            <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>
                {whatsappMode === "FULL"
                  ? "Full: the team sends, pins and makes tasks in its groups."
                  : "Read only: only automatic lead messages go out."}
              </span>
              {controls.whatsappModeToggle && (
                <button
                  type="button"
                  disabled={pending}
                  className="font-medium text-foreground underline-offset-4 hover:underline disabled:opacity-60"
                  onClick={() => changeMode(whatsappMode === "FULL" ? "READ_ONLY" : "FULL")}
                >
                  {whatsappMode === "FULL" ? "Make read only" : "Let the team run it"}
                </button>
              )}
            </p>
          )}
          {state === "platform" && !blockedReason && !portal && (
            <p className="mt-1 text-xs text-muted-foreground">
              Running on the platform Google account until the agency connects its own login.
            </p>
          )}
          {controls.signInLink && connection?.connectedViaLinkAt && (
            <p className="mt-1 text-xs text-muted-foreground">
              The agency signed in through a link on {shortDate(connection.connectedViaLinkAt)}.
            </p>
          )}
          {state === "broken" && controls.rawError && connection?.lastError && (
            <p className="mt-1 text-xs text-destructive">{connection.lastError}</p>
          )}
          {state === "broken" && portal && (
            <p className="mt-1 text-xs text-destructive">This login stopped working. Reconnect it so your clients&apos; work keeps running.</p>
          )}
          {state === "reconnect" && (
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
              {portal
                ? "This login needs a fresh sign-in before it can be used. Reconnect it."
                : "Signed in on an older Google app, so nothing uses this login. Sign in again to move it to the platform's Google app."}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <StatusChip state={state} host={host} />
          <Button
            type="button"
            size="sm"
            variant={(state === "broken" || state === "reconnect") && !editing ? "default" : "outline"}
            aria-expanded={editing}
            disabled={!!blockedReason || readOnly}
            title={readOnly ? TEAM_READ_ONLY : undefined}
            onClick={() => {
              setEditing((v) => !v);
              setError(null);
            }}
          >
            {actionLabel}
          </Button>
          {connection && !readOnly && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={pending}
              className="text-muted-foreground hover:text-destructive"
              onClick={disconnect}
            >
              Disconnect
            </Button>
          )}
        </div>
      </div>

      {editing && usesGoogle && !blockedReason && !readOnly && (
        <form
          action="/api/integrations/google/connect"
          method="get"
          className="analytics-subcard mt-3 space-y-3 rounded-xl border border-border/60 bg-muted/30 p-4 sm:ml-12"
        >
          <input type="hidden" name="agencyId" value={agencyId} />
          <input type="hidden" name="service" value={row.service} />
          {portal && <input type="hidden" name="host" value="portal" />}
          {row.service === "GOOGLE_ADS" && (
            <div className="max-w-sm space-y-1.5">
              <Label htmlFor="manager-customer-id">Google Ads manager account ID</Label>
              <Input
                id="manager-customer-id"
                name="managerCustomerId"
                placeholder="123-456-7890"
                required
                autoFocus
                value={managerId}
                onChange={(e) => setManagerId(e.target.value)}
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            {ownWords}
            {controls.signInLink && isSignInLinkService(row.service) && " If the agency won't share it, send them a sign-in link instead."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm">Sign in with Google</Button>
            {controls.signInLink && isSignInLinkService(row.service) && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending || (row.service === "GOOGLE_ADS" && !managerId.trim())}
              onClick={makeLink}
            >
              <Link2 className="h-3.5 w-3.5" />
              {pending ? "Making link..." : "Get sign-in link"}
            </Button>
            )}
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
          {newLink && (
            <div>
              <p className="text-xs text-muted-foreground">
                Send this to the agency. It works once and expires {shortDate(newLink.expiresAt)}. It&apos;s only
                shown now, so copy it before closing.
              </p>
              <CopyUrl url={newLink.url} label="Sign-in link" />
            </div>
          )}
        </form>
      )}

      {controls.signInLink && usesGoogle && openLink && !(editing && newLink) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground sm:ml-12">
          <span>
            Sign-in link sent {shortDate(openLink.createdAt)}, waiting for the agency. Expires{" "}
            {shortDate(openLink.expiresAt)}.
          </span>
          <button
            type="button"
            disabled={pending}
            className="font-medium text-foreground underline-offset-4 hover:underline disabled:opacity-60"
            onClick={() => cancelLink(openLink.id)}
          >
            Cancel link
          </button>
        </div>
      )}

      {editing && connectHref && !readOnly && (
        <div className="analytics-subcard mt-3 space-y-3 rounded-xl border border-border/60 bg-muted/30 p-4 sm:ml-12">
          <p className="text-xs text-muted-foreground">{ownWords}</p>
          <Button asChild size="sm">
            <a href={connectHref}>{row.connectLabel ?? "Sign in"}</a>
          </Button>
        </div>
      )}

      {editing && !usesGoogle && !row.connectHref && !readOnly && (
        <form
          onSubmit={connect}
          className="analytics-subcard mt-3 rounded-xl border border-border/60 bg-muted/30 p-4 sm:ml-12"
        >
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-56 flex-1 space-y-1.5">
              <Label htmlFor={`secret-${row.service}`}>{row.secretLabel}</Label>
              <Input
                id={`secret-${row.service}`}
                type="password"
                autoComplete="off"
                autoFocus
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
            </div>
            <Button type="submit" disabled={pending || !secret.trim()}>
              {pending ? "Checking..." : "Connect"}
            </Button>
          </div>
          {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
        </form>
      )}

      {connection?.webhookUrl && (
        <div className="mt-3 sm:ml-12">
          <p className="text-xs text-muted-foreground">{portal ? (row.portalWebhookHint ?? row.webhookHint) : row.webhookHint}</p>
          <CopyUrl url={connection.webhookUrl} />
        </div>
      )}
    </div>
  );
}

/** One segment per account, so setup progress reads at a glance. */
function SetupMeter({
  connections,
  kind,
  reportingLogins,
}: {
  connections: Connection[];
  kind: string;
  reportingLogins: ReportingLogin[];
}) {
  // Only the logins this agency can connect count towards setup, plus its reporting login.
  const rows = SERVICES.filter((row) => agencyMayConnect(kind, row.service));
  const keys = ["REPORTING", ...rows.map((r) => r.service)];
  const states = [reportingState(reportingLogins), ...rows.map((row) => stateOf(connections.find((c) => c.service === row.service)))];
  const connected = states.filter((s) => s === "connected").length;
  const broken = states.filter((s) => s === "broken" || s === "reconnect").length;
  const label = broken
    ? `${broken} ${broken === 1 ? "account needs" : "accounts need"} reconnecting`
    : connected === states.length
      ? "All accounts connected"
      : `${connected} of ${states.length} accounts connected`;

  return (
    <div className="w-full sm:w-56">
      <p
        className={cn(
          "text-[13px] font-semibold tabular-nums tracking-tight sm:text-right",
          broken > 0 && "text-rose-600 dark:text-rose-300",
        )}
      >
        {label}
      </p>
      <div
        aria-hidden
        className="mt-2 grid gap-1"
        style={{ gridTemplateColumns: `repeat(${states.length}, minmax(0, 1fr))` }}
      >
        {states.map((state, i) => (
          <span
            key={keys[i]}
            className={cn(
              "h-1.5 rounded-full transition-colors",
              state === "connected" && "bg-emerald-500",
              state === "broken" && "bg-rose-500",
              state === "reconnect" && "bg-amber-500",
              state === "off" && "bg-muted-foreground/20",
            )}
          />
        ))}
      </div>
    </div>
  );
}

export type ReportingLogin = { id: string; accountEmail: string; status: string };

/** Top of the agency page: name, client count, the accounts meter, and a sign-in result. */
export function AgencyHeader({
  agency,
  reportingLogins,
}: {
  agency: AgencyDetail;
  reportingLogins: ReportingLogin[];
}) {
  const params = useSearchParams();
  const googleResult = connectResult(params, "team");
  const clientCount = agency._count.clients;

  return (
    <div className="space-y-4">
      <div>
        <Link
          href="/admin/agencies"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Agencies
        </Link>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
          <div className="flex min-w-0 items-center gap-4">
            <span
              aria-hidden
              className={cn(
                "flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-2xl font-bold ring-1 ring-inset",
                "bg-violet-500/15 text-violet-700 ring-violet-500/30 dark:text-violet-200",
              )}
            >
              {agency.name.trim().charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-[28px] font-bold leading-tight tracking-tight">{agency.name}</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                <span className="tabular-nums">
                  {clientCount} {clientCount === 1 ? "client" : "clients"}
                </span>
                {agency.brandName !== agency.name && <>, shown to them as {agency.brandName}</>}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <SetupMeter connections={agency.connections} kind={agency.kind} reportingLogins={reportingLogins} />
          </div>
        </div>
      </div>

      <ConnectResultBanner result={googleResult} />
    </div>
  );
}

function reportingState(logins: ReportingLogin[]): ConnectionState {
  if (logins.some((l) => l.status === "CONNECTED")) return "connected";
  return logins.length ? "broken" : "off";
}

/**
 * The agency's reporting login: the Google login every client's Analytics and
 * Search Console read through (agency workspace, Add clients step 1). Same
 * action as Add clients; the sign-in comes back to Add clients to link accounts.
 */
function ReportingLoginRow({
  agencyId,
  logins,
  canConnect,
  host = "team",
  focused = false,
}: {
  agencyId: string;
  logins: ReportingLogin[];
  canConnect: boolean;
  host?: AccountsHost;
  focused?: boolean;
}) {
  const portal = host === "portal";
  const ref = useFocusScroll(focused);
  const [pending, start] = useTransition();
  const [newLink, setNewLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const state = reportingState(logins);

  function makeLink() {
    setLinkError(null);
    start(async () => {
      const r = await createAgencyReportingSignInLink(agencyId);
      if (!r.ok) {
        setLinkError(r.error);
        return;
      }
      setNewLink({ url: r.url, expiresAt: r.expiresAt });
    });
  }

  function connect() {
    start(async () => {
      try {
        const { url } = await startReportingLogin(agencyId, host);
        window.location.href = url;
      } catch {
        toast.error("Couldn't start the Google sign-in. Try again.");
      }
    });
  }

  return (
    <div
      ref={ref}
      id="account-REPORTING"
      data-focused={focused ? "true" : undefined}
      className={cn("scroll-mt-6 border-b border-border/40 px-5 py-4 transition-colors last:border-0", focused && FOCUS_RING)}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset transition-colors",
            ICON_BY_STATE[state],
          )}
        >
          <BarChart3 className="h-4 w-4" />
        </span>
        <div className="min-w-[220px] flex-1 basis-0">
          <p className="text-[13.5px] font-semibold leading-tight">Google Analytics and Search Console</p>
          <p className="mt-1 text-xs leading-snug text-muted-foreground">
            Reads every client&apos;s GA4 and Search Console. Sign in with a Google account that can see them.
          </p>
          {logins.map((l) => (
            <p key={l.id} className={cn("mt-1 text-xs font-medium", l.status === "BROKEN" && "text-destructive")}>
              {l.accountEmail}
              {l.status === "BROKEN" ? " (sign in again)" : ""}
            </p>
          ))}
          {state === "off" && (
            <p className="mt-1 text-xs text-muted-foreground">
              After signing in, you pick which clients&apos; accounts to link.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <StatusChip state={state} host={host} />
          <Button
            type="button"
            size="sm"
            variant={state === "broken" && !editing ? "default" : "outline"}
            aria-expanded={editing}
            disabled={!canConnect}
            title={canConnect ? undefined : portal ? TEAM_READ_ONLY : "Only admins and managers can connect logins"}
            onClick={() => {
              setEditing((v) => !v);
              setLinkError(null);
            }}
          >
            {editing ? "Cancel" : state === "off" ? "Connect" : state === "broken" ? "Reconnect" : "Add another login"}
          </Button>
        </div>
      </div>

      {editing && canConnect && (
        <div className="analytics-subcard mt-3 space-y-3 rounded-xl border border-border/60 bg-muted/30 p-4 sm:ml-12">
          <p className="text-xs text-muted-foreground">
            {portal
              ? "Sign in with your agency's own Google account, one that can see your clients' Analytics and Search Console."
              : "Sign in here with this agency's own login, never another agency's. If the agency won't share it, send them a sign-in link instead."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={pending} onClick={connect}>
              Sign in with Google
            </Button>
            {rowControls(host).signInLink && (
              <Button type="button" size="sm" variant="outline" disabled={pending} onClick={makeLink}>
                <Link2 className="h-3.5 w-3.5" />
                {pending ? "Making link..." : "Get sign-in link"}
              </Button>
            )}
          </div>
          {linkError && <p className="text-xs text-destructive">{linkError}</p>}
          {newLink && (
            <div>
              <p className="text-xs text-muted-foreground">
                Send this to the agency. They sign in with the Google account that can see their clients&apos;
                Analytics and Search Console. It works once and expires {shortDate(newLink.expiresAt)}. It&apos;s only
                shown now, so copy it before closing.
              </p>
              <CopyUrl url={newLink.url} label="Sign-in link" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The Connected accounts tab: call-lead problems (team), every login the agency's clients run on.
 * `host: "portal"` is the agency's own Settings (and a read-only team MEMBER there): see
 * `accountRowsFor` / `rowControls` for what it drops. `focus` (from `?focus=`) highlights a row.
 */
export function AgencyAccounts({
  agency,
  reportingLogins,
  canConnectReporting,
  host = "team",
  focus,
  readOnly = false,
}: {
  agency: AccountsAgency;
  reportingLogins: ReportingLogin[];
  canConnectReporting: boolean;
  host?: AccountsHost;
  focus?: string;
  readOnly?: boolean;
}) {
  const portal = host === "portal";
  const params = useSearchParams();
  const leadErrors = rowControls(host).leadErrors;
  const leadProblems = agency.leadProblems ?? [];
  return (
    <div className="min-w-0 space-y-6">
      {portal && <ConnectResultBanner result={connectResult(params, "portal")} />}
      {leadProblems.length > 0 && (
        <Card className="!gap-0 !py-0 overflow-hidden">
          <SectionHeader
            icon={AlertTriangle}
            iconClass="bg-amber-500/12 text-amber-600 ring-amber-500/25 dark:text-amber-300"
            title="Call leads that need a look"
            subtitle="These calls haven't reached the client's WhatsApp group."
          />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <tbody>
                {leadProblems.map((l) => (
                  <tr key={l.id} className="border-t border-border/40 first:border-0">
                    <td className="px-5 py-2.5 font-medium">{l.clientAccount.businessName}</td>
                    <td className="px-5 py-2.5 text-muted-foreground">
                      {leadErrors ? (l.error ?? l.status) : portalLeadStatus(l.status)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-2.5 text-right tabular-nums text-muted-foreground">
                      {new Date(l.callStartedAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card id="connected-accounts" className="!gap-0 !py-0 scroll-mt-6 overflow-hidden">
        <SectionHeader
          icon={Link2}
          title="Connected accounts"
          subtitle={
            portal
              ? "The logins your clients' work runs on. Connect your own; anything else is managed by your account manager."
              : "This agency's clients only ever run on these, never on another agency's."
          }
        />
        <ReportingLoginRow
          agencyId={agency.id}
          logins={reportingLogins}
          canConnect={canConnectReporting && !readOnly}
          host={host}
          focused={focus === "REPORTING"}
        />
        {accountRowsFor(host).map((row) => (
          <ServiceCard
            key={row.service}
            agencyId={agency.id}
            row={row}
            connection={agency.connections.find((c) => c.service === row.service)}
            openLink={agency.openLinks?.find((l) => l.service === row.service)}
            onPlatform={agency.onPlatform.includes(row.service)}
            whatsappMode={row.service === "WHATSAPP" ? agency.whatsappMode : null}
            host={host}
            focused={focus === row.service}
            readOnly={readOnly}
          />
        ))}
      </Card>
    </div>
  );
}

/** The Settings tab: agency details and delete. The page adds the intake link below. */
/** The portal's copy carries no internal name, kind or client count (those are the team's). */
export type AgencySettingsData = Pick<AgencyDetail, "id" | "brandName" | "logoUrl" | "reportEmail" | "replyToEmail" | "accentColor"> &
  Partial<Pick<AgencyDetail, "name" | "kind" | "_count">>;

/** `host: "portal"` is the agency editing itself: brand fields only (no internal name, no Delete). */
export function AgencySettings({
  agency,
  host = "team",
  readOnly = false,
}: {
  agency: AgencySettingsData;
  host?: "team" | "portal";
  readOnly?: boolean;
}) {
  const portal = host === "portal";
  const router = useRouter();
  const [name, setName] = useState(agency.name ?? "");
  const [brandName, setBrandName] = useState(agency.brandName);
  const [reportEmail, setReportEmail] = useState(agency.reportEmail ?? "");
  const [replyToEmail, setReplyToEmail] = useState(agency.replyToEmail ?? "");
  const [accentColor, setAccentColor] = useState(agency.accentColor ?? "");
  const [pending, start] = useTransition();
  // The house agency can't be deleted (deleteAgency refuses it too), so it has no Delete card.
  const isHouse = agency.kind === "HOUSE" || portal;
  const clientCount = agency._count?.clients ?? 0;
  const [logoUrl, setLogoUrl] = useState(agency.logoUrl ?? "");
  const dirty =
    (!portal && name !== (agency.name ?? "")) ||
    logoUrl !== (agency.logoUrl ?? "") ||
    brandName !== agency.brandName ||
    reportEmail !== (agency.reportEmail ?? "") ||
    replyToEmail !== (agency.replyToEmail ?? "") ||
    accentColor !== (agency.accentColor ?? "");

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (
      replyToEmail !== (agency.replyToEmail ?? "") &&
      !window.confirm("Change the reply-to email? Client replies will go to the new address.")
    ) {
      return;
    }
    start(async () => {
      const r = portal
        ? await updatePortalAgencySettings({ brandName, logoUrl, reportEmail, replyToEmail, accentColor })
        : await updateAgency(agency.id, { name, brandName, logoUrl, reportEmail, replyToEmail, accentColor });
      if (r.ok) {
        toast.success("Details saved");
        router.refresh();
      } else {
        toast.error(r.error);
      }
    });
  }

  function remove() {
    if (!window.confirm(`Delete ${agency.name ?? "this agency"}? This can't be undone.`)) return;
    start(async () => {
      const r = await deleteAgency(agency.id);
      if (!r.ok) toast.error(r.error);
      else router.push("/admin/agencies");
    });
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Card className="!gap-0 !py-0 overflow-hidden">
            <SectionHeader icon={UserRound} title="Agency details" />
            <form onSubmit={save} className="p-5">
              <fieldset disabled={readOnly} className="min-w-0 space-y-4 border-0 p-0">
              {!portal && (
                <div className="space-y-1.5">
                  <Label htmlFor="agency-name">Agency name</Label>
                  <Input id="agency-name" value={name} onChange={(e) => setName(e.target.value)} />
                  <p className="text-xs text-muted-foreground">What your team sees.</p>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="agency-brand">Name clients see</Label>
                <Input id="agency-brand" value={brandName} onChange={(e) => setBrandName(e.target.value)} />
                <p className="text-xs text-muted-foreground">
                  {portal ? "The name on your clients' emails, reports and portal." : "Clients never see the house agency's name."}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="agency-logo">Logo link</Label>
                <Input
                  id="agency-logo"
                  type="url"
                  value={logoUrl}
                  placeholder="https://example.com/logo.png"
                  onChange={(e) => setLogoUrl(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">A link to your logo image. Leave empty for none.</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="agency-report">Owner&apos;s report email</Label>
                <Input
                  id="agency-report"
                  type="email"
                  value={reportEmail}
                  onChange={(e) => setReportEmail(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">Where the agency owner gets reports.</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="agency-reply-to">Client reply-to email</Label>
                <Input
                  id="agency-reply-to"
                  type="email"
                  value={replyToEmail}
                  onChange={(e) => setReplyToEmail(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Where client replies go when email is sent in this agency&apos;s name from the platform account.
                  Without it, that email isn&apos;t sent.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="agency-accent">Accent colour</Label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label="Pick accent colour"
                    value={/^#[0-9a-f]{6}$/i.test(accentColor) ? accentColor : "#000000"}
                    onChange={(e) => setAccentColor(e.target.value)}
                    className="h-9 w-10 shrink-0 cursor-pointer rounded-md border border-border bg-card p-1"
                  />
                  <Input
                    id="agency-accent"
                    value={accentColor}
                    placeholder="#0f6e6a"
                    onChange={(e) => setAccentColor(e.target.value)}
                  />
                </div>
                <p className="text-xs text-muted-foreground">Used for this agency&apos;s reports. Leave empty for the default.</p>
              </div>
              <div className="flex justify-end pt-1">
                <Button type="submit" size="sm" disabled={pending || !dirty || readOnly}>
                  {pending ? "Saving..." : "Save details"}
                </Button>
              </div>
            </fieldset>
            </form>
          </Card>

      <div className="min-w-0 space-y-6">
          {!isHouse && (
            <Card className="!gap-0 !py-0 overflow-hidden">
              <div className="space-y-3 p-5">
                <div>
                  <h2 className="text-[13.5px] font-semibold tracking-tight">Delete agency</h2>
                  <p className="mt-1 text-xs leading-snug text-muted-foreground">
                    {clientCount > 0
                      ? `Move its ${clientCount} ${clientCount === 1 ? "client" : "clients"} to another agency first.`
                      : "This removes the agency and its connected accounts. It can't be undone."}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending || clientCount > 0}
                  className="text-destructive hover:text-destructive"
                  onClick={remove}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete agency
                </Button>
              </div>
            </Card>
          )}
      </div>
    </div>
  );
}
