"use client";

// Data sources card (parity spec §6.1, task B5), on the client's page for the
// team. Per Google service: the login in use (or why there is none), the pin,
// the client's chosen ids, a picker of what that login can see, setup steps
// when nothing is connected, grey Ads link requests, and a one-time sign-in
// link the team copies and passes on (nothing is emailed).
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Check, Clock, Copy, Link2, Loader2, Plus, RefreshCw, Search, Unlink, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  disconnectClientLogin,
  getAdsLinkStatusAction,
  getDataSourceHistory,
  getDataSources,
  listVisibleProperties,
  sendAdsLinkRequestAction,
  sendClientSignInLink,
  setAgencyLogin,
  setDataSourceIds,
  setPinned,
  type DataSourceView,
  type IdHistory,
  type PickerItem,
  type SourceHistoryMap,
} from "@/actions/data-sources";
import { releaseDataSourceIdAction } from "@/actions/data-source-release";
import {
  getPortalDataSourceHistory,
  getPortalDataSources,
  listPortalVisibleProperties,
  setPortalDataSourceIds,
} from "@/actions/portal-clients";
import { clientsFeatureVisible, type ClientsHost } from "@/components/analytics/clients/clients-page-config";
import type { GoogleService, LoginKind } from "@/lib/platform/client-login";
import type { VisibleProperty } from "@/lib/platform/visible-properties";
import { intakeAccessSteps } from "@/lib/intake/access-steps";
import { loginIdOf, loginSelect } from "./login-select";

const SERVICE_LABEL: Record<GoogleService, string> = {
  GOOGLE_GBP: "Google Business Profile",
  GOOGLE_ADS: "Google Ads / LSA",
  GOOGLE_GA: "Google Analytics",
  GOOGLE_GSC: "Search Console",
};
const STEP_KEY: Record<GoogleService, string> = { GOOGLE_GBP: "gbp", GOOGLE_ADS: "ads", GOOGLE_GA: "ga", GOOGLE_GSC: "gsc" };
const KIND_LABEL: Record<LoginKind, string> = { CLIENT: "Client's own login", AGENCY: "Agency's login", GREY: "Platform account" };
const ID_HINT: Record<GoogleService, string> = {
  GOOGLE_GBP: "Location id",
  GOOGLE_ADS: "Customer id (10 digits)",
  GOOGLE_GA: "Property id",
  GOOGLE_GSC: "https://example.com/ or sc-domain:example.com",
};
const SEARCH_HINT: Record<GoogleService, string> = {
  GOOGLE_GBP: "Search by business name, address or location id",
  GOOGLE_ADS: "Search by account name or customer id",
  GOOGLE_GA: "Search by account, property name or id",
  GOOGLE_GSC: "Search by website",
};
const LINK_STATUS: Record<string, string> = {
  PENDING: "Pending: waiting for the client to accept",
  ACTIVE: "Accepted",
  REFUSED: "Refused",
  CANCELED: "Cancelled",
  INACTIVE: "Inactive",
  NONE: "No link request",
};

export function DataSourcesCard({
  clientAccountId,
  onIdsChanged,
  host = "team",
  focus,
  connectLoginHref,
}: {
  clientAccountId: string;
  /** Team: this service is scrolled to, highlighted, and its picker opened (?focus= on the client page). */
  focus?: GoogleService;
  /** Team: where the agency's logins are connected (its agency page, Accounts tab), linked from the setup steps. */
  connectLoginHref?: string;
  /** Portal: the agency's own view (portal actions; no pin, sign-in link, link request or release). */
  host?: ClientsHost;
  /** GBP / Ads ids changed: the client form's own id fields follow. */
  onIdsChanged?: (service: GoogleService, ids: string[]) => void;
}) {
  const [services, setServices] = useState<DataSourceView[] | null>(null);
  const [accessEmail, setAccessEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Ids whose history was loading or queued while this card was open ("service:id").
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const remember = useCallback((map: SourceHistoryMap) => {
    const keys = Object.entries(map).flatMap(([service, ids]) => Object.keys(ids ?? {}).map((id) => `${service}:${id}`));
    if (keys.length) setSeen((prev) => (keys.every((k) => prev.has(k)) ? prev : new Set([...prev, ...keys])));
  }, []);

  const fetchView = useCallback(async () => {
    try {
      return host === "portal" ? await getPortalDataSources(clientAccountId) : await getDataSources(clientAccountId);
    } catch {
      return { ok: false as const, error: "Couldn't load data sources" };
    }
  }, [clientAccountId, host]);

  const apply = useCallback((r: Awaited<ReturnType<typeof fetchView>>): DataSourceView[] | null => {
    if (!r.ok) {
      setError(r.error);
      return null;
    }
    setServices(r.services);
    remember(Object.fromEntries(r.services.map((v) => [v.service, v.history])));
    setAccessEmail(r.accessEmail);
    setError(null);
    return r.services;
  }, [remember]);

  const load = useCallback(async () => apply(await fetchView()), [apply, fetchView]);

  // History loading / queued per id: polled while any is pending, and for a
  // minute after a change (the backfill picks a new id up a moment after it's saved).
  const [history, setHistory] = useState<SourceHistoryMap | null>(null);
  const [polls, setPolls] = useState(0);
  const watchUntil = useRef(0);
  const current: SourceHistoryMap = history ?? Object.fromEntries((services ?? []).map((s) => [s.service, s.history]));
  const pendingAny = Object.values(current).some((m) => m && Object.keys(m).length > 0);

  const changed = useCallback(async () => {
    watchUntil.current = Date.now() + 60_000;
    setHistory(null);
    return load();
  }, [load]);

  useEffect(() => {
    if (!services || (!pendingAny && Date.now() > watchUntil.current)) return;
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const h = await (host === "portal" ? getPortalDataSourceHistory : getDataSourceHistory)(clientAccountId);
        if (alive) {
          setHistory(h);
          remember(h);
        }
      } catch {
        // Keep the last state; the next poll tries again.
      }
      if (alive) setPolls((n) => n + 1);
    }, 5000);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [services, pendingAny, polls, host, clientAccountId, remember]);

  useEffect(() => {
    let alive = true;
    fetchView().then((r) => {
      if (alive) apply(r);
    });
    return () => {
      alive = false;
    };
  }, [fetchView, apply]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!services) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading data sources…
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {services.map((s) => (
        <ServiceRow
          key={s.service}
          clientAccountId={clientAccountId}
          view={s}
          host={host}
          accessEmail={accessEmail}
          history={current[s.service] ?? {}}
          loadedNow={(id) => seen.has(`${s.service}:${id}`)}
          onChanged={changed}
          onIdsChanged={onIdsChanged}
          focused={s.service === focus}
          connectLoginHref={connectLoginHref}
        />
      ))}
    </div>
  );
}

/**
 * What the login can see: a note that only added entries are read, a search box
 * (name, website or id), and the list with this client's likely matches first.
 */
function VisibleList({
  service,
  all,
  unchosen,
  pending,
  onAdd,
}: {
  service: GoogleService;
  all: PickerItem[];
  unchosen: PickerItem[];
  pending: boolean;
  onAdd: (item: VisibleProperty) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = q ? unchosen.filter((v) => v.label.toLowerCase().includes(q) || v.id.toLowerCase().includes(q)) : unchosen;
  const matches = unchosen.filter((v) => v.match).length;

  return (
    <div className="mt-2 overflow-hidden rounded-lg border border-border/60">
      <div className="space-y-2 border-b border-border/60 bg-muted/30 px-3 py-2">
        <p className="text-[11px] text-muted-foreground">
          Only what you add here is read for this client. Everything else this login can see is ignored.
          {matches > 0 && ` ${matches === 1 ? "1 entry looks" : `${matches} entries look`} like this client's and ${matches === 1 ? "is" : "are"} listed first.`}
        </p>
        {unchosen.length > 0 && (
          <div className="relative">
            <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={SEARCH_HINT[service]}
              aria-label={`Search what this ${SERVICE_LABEL[service]} login can see`}
              className="h-8 pl-8 text-xs"
            />
          </div>
        )}
      </div>
      <div className="max-h-56 overflow-y-auto overscroll-contain">
        {unchosen.length === 0 ? (
          <p className="px-3 py-2 text-xs text-muted-foreground">
            {all.length ? "Everything this login can see is already chosen." : "This login can't see anything yet."}
          </p>
        ) : shown.length === 0 ? (
          <p className="px-3 py-2 text-xs text-muted-foreground">Nothing matches &ldquo;{query.trim()}&rdquo;.</p>
        ) : (
          shown.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => onAdd(v)}
              disabled={pending || v.takenByOtherClient}
              title={v.takenByOtherClient ? "Another client already has this id" : undefined}
              className={cn(
                "flex w-full items-center justify-between gap-2 border-b border-border/40 px-3 py-1.5 text-left text-xs last:border-b-0 hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent",
                v.match && "bg-primary/5",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                {v.match && (
                  <span className="shrink-0 rounded-full bg-primary/12 px-2 py-0.5 text-[10.5px] font-medium text-primary ring-1 ring-inset ring-primary/25">
                    {v.match === "website" ? "Matches website" : "Matches name"}
                  </span>
                )}
                <span className="truncate text-foreground">{v.label}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1 font-mono text-muted-foreground">
                {v.label !== v.id && v.id}
                {v.takenByOtherClient ? (
                  <span className="font-sans text-[10.5px]">· another client</span>
                ) : (
                  <Plus className="h-3 w-3" />
                )}
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

/**
 * The client's own login for this service (team only): whether it's the one in
 * use, a way to use it when a pin points elsewhere, and Disconnect, so a wrong
 * account or one missing a permission can be replaced by a new sign-in link.
 */
function ClientLoginLine({
  login,
  inUse,
  pending,
  onUse,
  onDisconnect,
}: {
  login: { email: string | null; working: boolean };
  inUse: boolean;
  pending: boolean;
  onUse: () => void;
  onDisconnect: () => void;
}) {
  const who = <span className="font-medium text-foreground">{login.email ?? "address unknown"}</span>;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs">
      <span className="min-w-0 flex-1 text-muted-foreground">
        {!login.working ? (
          <>The client&apos;s own login ({who}) needs reconnecting. Disconnect it, then send a new sign-in link.</>
        ) : inUse ? (
          <>Using the client&apos;s own login: {who}.</>
        ) : (
          <>The client&apos;s own login ({who}) is connected but not in use, because Login is set to another option.</>
        )}
      </span>
      {login.working && !inUse && (
        <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={onUse} disabled={pending}>
          Use it
        </Button>
      )}
      <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-bad hover:text-bad" onClick={onDisconnect} disabled={pending}>
        <Unlink className="h-3 w-3" /> Disconnect
      </Button>
    </div>
  );
}

/** The id's 60-day history: loading now, waiting its turn, or just loaded. */
// After "What this login can see": whether a chosen id is in that list. A chosen id the login
// can't reach is what the nightly fetch reports as "access denied".
function ReachChip({ reachable }: { reachable: boolean }) {
  return reachable ? (
    <span className="shrink-0 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-medium text-emerald-600 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-400">
      This login can see it
    </span>
  ) : (
    <span
      className="shrink-0 rounded-full bg-destructive/12 px-2 py-0.5 text-[10.5px] font-medium text-destructive ring-1 ring-inset ring-destructive/25"
      title="Give this login access to it, or remove it if it isn't this client's"
    >
      This login can&apos;t see it
    </span>
  );
}

function HistoryChip({ history, loaded }: { history?: IdHistory; loaded: boolean }) {
  const chip = "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1";
  if (history?.state === "running") {
    return (
      <span className={cn(chip, "bg-primary/10 text-primary ring-primary/25")} title="Loading the last 60 days from Google">
        <Loader2 className="h-3 w-3 animate-spin" /> Loading history
      </span>
    );
  }
  if (history?.state === "queued") {
    const where = history.position === 1 ? "next" : history.position ? `#${history.position} in line` : null;
    return (
      <span
        className={cn(chip, "bg-muted text-muted-foreground ring-border")}
        title="Waiting its turn to load the last 60 days (a few sources load at a time)"
      >
        <Clock className="h-3 w-3" /> Queued{where ? `, ${where}` : ""}
      </span>
    );
  }
  if (loaded) {
    return (
      <span className={cn(chip, "bg-emerald-500/12 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300")}>
        <Check className="h-3 w-3" /> History loaded
      </span>
    );
  }
  return null;
}

function LoginChip({ view, portal }: { view: DataSourceView; portal: boolean }) {
  const ok = view.login.ok;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset",
        ok
          ? "bg-emerald-500/12 text-emerald-600 ring-emerald-500/25 dark:text-emerald-400"
          : view.login.ok === false && view.login.code === "feature_off"
            ? "bg-muted text-muted-foreground ring-border"
            : "bg-amber-500/12 text-amber-600 ring-amber-500/25 dark:text-amber-400",
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", ok ? "bg-emerald-500" : "bg-amber-500")} />
      {view.login.ok ? (portal && view.login.kind === "GREY" ? "Shared login" : KIND_LABEL[view.login.kind]) : view.login.label}
    </span>
  );
}

function ServiceRow({
  clientAccountId,
  view,
  host,
  accessEmail,
  onChanged,
  onIdsChanged,
  focused = false,
  connectLoginHref,
  history,
  loadedNow,
}: {
  clientAccountId: string;
  /** Chosen ids whose 60-day history is loading or queued. */
  history: Record<string, IdHistory>;
  /** The id's history was loading or queued earlier while this card was open (now it's in). */
  loadedNow: (id: string) => boolean;
  focused?: boolean;
  connectLoginHref?: string;
  view: DataSourceView;
  host: ClientsHost;
  accessEmail: string | null;
  onChanged: () => Promise<DataSourceView[] | null>;
  onIdsChanged?: (service: GoogleService, ids: string[]) => void;
}) {
  const { service } = view;
  const [pending, start] = useTransition();
  const [visible, setVisible] = useState<PickerItem[] | null>(null);
  const [visibleError, setVisibleError] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [signInUrl, setSignInUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [adsId, setAdsId] = useState("");
  const [linkStatus, setLinkStatus] = useState<Record<string, string>>({});

  const portal = host === "portal";
  const showPin = clientsFeatureVisible(host, "loginPin");
  const showAdsRequest = clientsFeatureVisible(host, "adsLinkRequest");
  const showSignIn = clientsFeatureVisible(host, "signInLink");
  const showRelease = clientsFeatureVisible(host, "releaseId");
  const sharedLogin = view.login.ok && view.login.kind === "GREY";
  const featureOff = !view.login.ok && view.login.code === "feature_off";
  const notConnected = !view.login.ok && view.login.code === "not_connected";
  const showAdsLink = showAdsRequest && service === "GOOGLE_ADS" && !featureOff && (notConnected || (view.login.ok && view.login.kind === "GREY"));
  const steps = intakeAccessSteps(accessEmail).find((a) => a.key === STEP_KEY[service]);

  function saveIds(next: VisibleProperty[]) {
    start(async () => {
      const r = await (portal ? setPortalDataSourceIds : setDataSourceIds)(
        clientAccountId,
        service,
        next.map((i) => ({ id: i.id, label: i.label })),
      );
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      // The ids as stored (normalized), for the client form's own fields.
      const after = (await onChanged())?.find((v) => v.service === service);
      if (after) onIdsChanged?.(service, after.ids.map((i) => i.id));
    });
  }

  function add(item: VisibleProperty) {
    if (view.ids.some((i) => i.id === item.id)) return;
    saveIds([...view.ids, item]);
  }

  function addManual() {
    const id = manual.trim();
    if (!id) return;
    setManual("");
    // No label: the server normalizes the id and the row shows that.
    add({ id, label: "" });
  }

  function loadVisible() {
    start(async () => {
      const r = await (portal ? listPortalVisibleProperties : listVisibleProperties)(clientAccountId, service);
      if (r.ok) {
        setVisible(r.items);
        setVisibleError(null);
      } else {
        setVisible(null);
        setVisibleError(r.error);
      }
    });
  }

  // Opened from a "Link" button: bring this service into view and list what its login can see.
  const rowRef = useRef<HTMLDivElement>(null);
  const autoLoaded = useRef(false);
  useEffect(() => {
    if (!focused || autoLoaded.current) return;
    autoLoaded.current = true;
    rowRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    if (view.login.ok && !(portal && sharedLogin)) loadVisible();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when first shown focused
  }, [focused]);

  const loginChoice = loginSelect(view);

  function chooseLogin(value: string) {
    const loginId = loginIdOf(value);
    if (loginId) tieLogin(loginId);
    else pin(value);
  }

  /** Tie this service to one agency reporting login, then list what that account can see. */
  function tieLogin(loginId: string) {
    start(async () => {
      const r = await setAgencyLogin(clientAccountId, service, loginId);
      if (!r.ok) toast.error(r.error);
      await onChanged();
      if (!r.ok) return;
      const listed = await listVisibleProperties(clientAccountId, service);
      setVisible(listed.ok ? listed.items : null);
      setVisibleError(listed.ok ? null : listed.error);
    });
  }

  function pin(value: string) {
    start(async () => {
      const r = await setPinned(clientAccountId, service, value ? (value as LoginKind) : null);
      if (!r.ok) toast.error(r.error);
      await onChanged();
    });
  }

  function disconnectOwn() {
    if (!window.confirm(`Disconnect the client's own ${SERVICE_LABEL[service]} login? You can send a new sign-in link afterwards.`)) return;
    start(async () => {
      const r = await disconnectClientLogin(clientAccountId, service);
      if (!r.ok) toast.error(r.error);
      else {
        toast.success("Client's login disconnected");
        setVisible(null);
        setVisibleError(null);
      }
      await onChanged();
    });
  }

  function signInLink() {
    start(async () => {
      const r = await sendClientSignInLink(clientAccountId, service);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setSignInUrl(r.url);
      setCopied(false);
    });
  }

  async function copy() {
    if (!signInUrl) return;
    try {
      await navigator.clipboard.writeText(signInUrl);
      setCopied(true);
    } catch {
      toast.error("Couldn't copy; select the link instead");
    }
  }

  function sendLinkRequest() {
    start(async () => {
      const r = await sendAdsLinkRequestAction(clientAccountId, adsId);
      if (!r.ok) toast.error(r.error);
      else {
        toast.success("Link request sent");
        setAdsId("");
      }
      // The id is recorded only once Google accepted the request.
      const next = await onChanged();
      const ads = next?.find((v) => v.service === "GOOGLE_ADS");
      if (ads) onIdsChanged?.("GOOGLE_ADS", ads.ids.map((i) => i.id));
    });
  }

  function release(id: string) {
    if (!window.confirm(`Release ${id}? It leaves this client so its real owner can add it. This can't be undone.`)) return;
    start(async () => {
      const r = await releaseDataSourceIdAction(clientAccountId, service, id);
      if (!r.ok) toast.error(r.error);
      else toast.success(`${id} released`);
      await onChanged();
    });
  }

  function checkStatus(id: string) {
    start(async () => {
      const r = await getAdsLinkStatusAction(clientAccountId, id);
      setLinkStatus((s) => ({ ...s, [id]: r.ok ? LINK_STATUS[r.status] ?? r.status : r.error }));
    });
  }

  const unchosen = (visible ?? []).filter((v) => !view.ids.some((i) => i.id === v.id));

  return (
    <div
      ref={rowRef}
      id={`source-${service}`}
      className={cn(
        "scroll-mt-24 rounded-xl border bg-background/40 p-3.5 transition-shadow",
        focused ? "border-primary ring-2 ring-primary/30" : "border-border/60",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[13px] font-semibold text-foreground">{SERVICE_LABEL[service]}</p>
          <LoginChip view={view} portal={portal} />
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
        </div>
        {!featureOff && showPin && (
          <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            Login
            <select
              aria-label={`${SERVICE_LABEL[service]} login`}
              value={loginChoice.value}
              onChange={(e) => chooseLogin(e.target.value)}
              disabled={pending}
              className="h-7 rounded-md border border-input bg-background px-2 text-xs text-foreground"
            >
              <option value="">Automatic</option>
              <option value="CLIENT">Client&apos;s own</option>
              <option value="AGENCY">Agency&apos;s</option>
              {loginChoice.logins.length > 0 && (
                <optgroup label="Agency reporting login">
                  {loginChoice.logins.map((l) => (
                    <option key={l.id} value={l.value} disabled={l.disabled}>
                      {l.email}
                      {l.working ? "" : " (sign in again)"}
                    </option>
                  ))}
                </optgroup>
              )}
              <option value="GREY">Platform account</option>
            </select>
          </label>
        )}
      </div>

      {showPin && view.reportingLogin && !featureOff && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs">
          <span className="min-w-0 flex-1 text-muted-foreground">
            Reads through the agency&apos;s reporting login{" "}
            <span className="font-medium text-foreground">{view.reportingLogin.email ?? "(address unknown)"}</span> only. Choose
            another login above to change it.
          </span>
          <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => pin("")} disabled={pending}>
            Use automatic order
          </Button>
        </div>
      )}

      {showPin && view.clientLogin && !featureOff && (
        <ClientLoginLine
          login={view.clientLogin}
          inUse={view.login.ok && view.login.kind === "CLIENT"}
          pending={pending}
          onUse={() => pin("CLIENT")}
          onDisconnect={disconnectOwn}
        />
      )}

      {featureOff ? (
        <p className="mt-2 text-xs text-muted-foreground">This feature is off for the client&apos;s agency.</p>
      ) : (
        <>
          {/* Chosen ids */}
          <div className="mt-3 flex flex-col gap-1.5">
            {view.ids.length === 0 && <p className="text-xs text-muted-foreground">Nothing chosen yet.</p>}
            {view.ids.map((i) => (
              <div key={i.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs">
                <span className="min-w-0 flex-1 truncate text-foreground">
                  {i.label !== i.id ? `${i.label} ` : ""}
                  <span className="font-mono text-muted-foreground">{i.id}</span>
                </span>
                {visible && <ReachChip reachable={visible.some((v) => v.id === i.id)} />}
                <HistoryChip history={history[i.id]} loaded={!history[i.id] && loadedNow(i.id)} />
                {showAdsLink && (
                  <>
                    {linkStatus[i.id] && <span className="text-muted-foreground">{linkStatus[i.id]}</span>}
                    <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => checkStatus(i.id)} disabled={pending}>
                      <RefreshCw className="h-3 w-3" /> Link status
                    </Button>
                  </>
                )}
                <button
                  type="button"
                  aria-label={`Remove ${i.id}`}
                  onClick={() => saveIds(view.ids.filter((x) => x.id !== i.id))}
                  disabled={pending}
                  className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          {/* Removed ids: still this client's until released (a mistyped or unused id) */}
          {showRelease && view.removed.length > 0 && (
            <div className="mt-3 flex flex-col gap-1.5">
              <p className="text-[11px] font-medium text-muted-foreground">Removed</p>
              {view.removed.map((i) => (
                <div
                  key={i.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border px-2.5 py-1.5 text-xs"
                >
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {i.label !== i.id ? `${i.label} ` : ""}
                    <span className="font-mono">{i.id}</span>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => release(i.id)}
                    disabled={pending}
                    title="Free this id for its real owner (only if it never held data)"
                  >
                    <Unlink className="h-3 w-3" /> Release
                  </Button>
                </div>
              ))}
            </div>
          )}

          {/* Picker */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {view.login.ok && !(portal && sharedLogin) && (
              <Button type="button" size="sm" variant="outline" className="h-8" onClick={loadVisible} disabled={pending}>
                <Search className="h-3.5 w-3.5" /> What this login can see
              </Button>
            )}
            {!(portal && (sharedLogin || !view.login.ok)) && (
              <>
              <Input
                value={manual}
                onChange={(e) => setManual(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addManual();
                  }
                }}
                placeholder={ID_HINT[service]}
                aria-label={`Add a ${SERVICE_LABEL[service]} id`}
                className="h-8 w-56 text-xs"
              />
              <Button type="button" size="sm" variant="ghost" className="h-8" onClick={addManual} disabled={pending || !manual.trim()}>
                <Plus className="h-3.5 w-3.5" /> Add
              </Button>
              </>
            )}
          </div>
          {portal && sharedLogin && (
            <p className="mt-2 text-xs text-muted-foreground">Ask your account manager to connect this account.</p>
          )}
          {visibleError && <p className="mt-2 text-xs text-destructive">{visibleError}</p>}
          {visible && (
            <VisibleList
              service={service}
              all={visible}
              unchosen={unchosen}
              pending={pending}
              onAdd={add}
            />
          )}

          {/* Setup steps when nothing is connected */}
          {notConnected && !portal && (
            <div className="mt-3 rounded-lg border border-dashed border-border/70 px-3 py-2.5 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Set up</p>
              {steps ? (
                <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                  {steps.steps.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ol>
              ) : connectLoginHref ? (
                <p className="mt-1">
                  {service === "GOOGLE_GA" || service === "GOOGLE_GSC"
                    ? "Connect the agency's Google login for Analytics and Search Console"
                    : `Connect the agency's ${SERVICE_LABEL[service]} login`}{" "}
                  on its{" "}
                  <a href={connectLoginHref} className="font-medium text-primary hover:underline">
                    Accounts tab
                  </a>
                  .
                </p>
              ) : (
                <p className="mt-1">Connect the agency&apos;s own Google login on its agency page, or the platform account.</p>
              )}
              <p className="mt-1">Or send the client a one-time sign-in link below.</p>
            </div>
          )}

          {portal && notConnected && (
            <p className="mt-3 text-xs text-muted-foreground">Ask your account manager to connect this account.</p>
          )}

          {/* Grey Ads link request */}
          {showAdsLink && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Input
                value={adsId}
                onChange={(e) => setAdsId(e.target.value)}
                placeholder="Client's Ads customer id"
                aria-label="Client's Ads customer id for a link request"
                inputMode="numeric"
                className="h-8 w-56 font-mono text-xs"
              />
              <Button type="button" size="sm" className="h-8" onClick={sendLinkRequest} disabled={pending || !adsId.trim()}>
                Send link request
              </Button>
            </div>
          )}

          {/* Per-client sign-in link (copied by the team, never emailed) */}
          {showSignIn && !(view.login.ok && view.login.kind === "CLIENT") && !view.clientLogin?.working && (
            <div className="mt-3 flex flex-col gap-1.5">
              <div>
                <Button type="button" size="sm" variant="outline" className="h-8" onClick={signInLink} disabled={pending}>
                  <Link2 className="h-3.5 w-3.5" /> Send sign-in link
                </Button>
              </div>
              {signInUrl && (
                <div className="flex items-center gap-2">
                  <Input readOnly aria-label="Sign-in link" value={signInUrl} onFocus={(e) => e.currentTarget.select()} className="h-8 font-mono text-[11px]" />
                  <Button type="button" size="sm" variant="ghost" className="h-8" onClick={copy}>
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? "Copied" : "Copy"}
                  </Button>
                </div>
              )}
              {signInUrl && (
                <p className="text-[11px] text-muted-foreground">
                  Single use, valid 7 days. Nothing is emailed: pass it to the client yourself.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
