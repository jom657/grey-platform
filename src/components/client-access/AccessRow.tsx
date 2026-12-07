"use client";

// One access row on the client's page: a header that opens it (done rows stay closed with a
// check) and the steps, copy button and forms. Colours are tokens; the agency accent comes in as
// --client-accent from AccessPage. Never the platform red (no primary utilities here).
import { useState, useTransition, type FormEvent } from "react";
import { Check, ChevronDown, Copy, ExternalLink, Loader2 } from "lucide-react";
import { checkAccessNow, skipAccessItem, submitAdsId, submitWordPressAccess, type AccessActionResult } from "@/actions/client-access-public";
import type { PublicAccessItem } from "@/lib/client-access/public";

type Props = {
  token: string;
  item: PublicAccessItem;
  /** The page's check after load is running: open rows it covers read "Checking". */
  checking?: boolean;
  open: boolean;
  onToggle: () => void;
  onItems: (items: PublicAccessItem[]) => void;
};

const ACCENT_BTN =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-[color:var(--client-accent)] px-5 text-sm font-semibold text-[color:var(--client-accent-foreground)] transition-opacity hover:opacity-90 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--client-accent)]";
const QUIET_BTN =
  "inline-flex min-h-11 items-center justify-center rounded-full px-4 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--client-accent)]";
const INPUT =
  "h-11 w-full min-w-0 rounded-[10px] border border-border bg-background px-3 text-base text-foreground placeholder:text-muted-foreground outline-none focus:border-[color:var(--client-accent)] focus:ring-2 focus:ring-[color:var(--client-accent)]/25";

/** Rows the background check looks at: ready, open, granted in Google (WordPress is checked by its form). */
export function checkable(item: PublicAccessItem): boolean {
  if (!item.ready || item.item === "WORDPRESS" || item.state === "DONE" || item.state === "SKIPPED") return false;
  return !(item.adsMode === "manager" && !item.adsCustomerId); // nothing to check before the id is typed
}

function statusLabel(item: PublicAccessItem, checking = false): string | null {
  if (checking && checkable(item)) return "Checking";
  if (item.state === "DONE") return "Done";
  if (item.state === "SKIPPED") return "Not used";
  if (item.state === "CHECKING") return "Checking";
  if (item.state === "RECEIVED") return "Received";
  return null;
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="flex items-center gap-2 rounded-[10px] border border-border bg-background py-1 pl-3 pr-1">
      <span className="min-w-0 flex-1 break-all font-medium text-foreground">{value}</span>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied" : `Copy ${value}`}
        className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-[color:var(--client-accent)] hover:bg-muted"
      >
        {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
        <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
      </button>
    </div>
  );
}

export function AccessRow({ token, item, checking = false, open, onToggle, onItems }: Props) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [adsId, setAdsId] = useState("");
  const [wp, setWp] = useState({ siteUrl: "", username: "", appPassword: "" });
  const done = item.state === "DONE";
  const skipped = item.state === "SKIPPED";
  const label = statusLabel(item, checking);

  const run = (action: () => Promise<AccessActionResult>, after?: () => void) => {
    setError(null);
    start(async () => {
      const res = await action();
      if (res.items) onItems(res.items);
      if (!res.ok) setError(res.error);
      else after?.();
    });
  };

  const sendAds = (e: FormEvent) => {
    e.preventDefault();
    run(() => submitAdsId(token, adsId), () => setAdsId(""));
  };
  const sendWp = (e: FormEvent) => {
    e.preventDefault();
    run(() => submitWordPressAccess(token, wp), () => setWp({ siteUrl: "", username: "", appPassword: "" }));
  };

  const bodyId = `access-${item.item}`;
  const showForms = item.ready && !skipped;
  const showAdsField = showForms && item.adsMode !== null;
  const showWpForm = showForms && item.item === "WORDPRESS" && !item.wordpressDone;
  // Check now is for rows the client grants in Google; WordPress is checked by its form.
  const showCheck = item.ready && !skipped && item.item !== "WORDPRESS" && !(item.adsMode === "manager" && !item.adsCustomerId);

  return (
    <li className="border-b border-border last:border-b-0">
      <button
        type="button"
        onClick={done ? undefined : onToggle}
        aria-expanded={done ? undefined : open}
        aria-controls={done ? undefined : bodyId}
        disabled={done}
        className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left disabled:cursor-default sm:px-5"
      >
        <span
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
            done ? "bg-[var(--good-soft)] text-good" : "border-2 border-border"
          }`}
          aria-hidden
        >
          {done && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
        </span>
        <span className={`min-w-0 flex-1 text-[15px] font-medium ${skipped ? "text-muted-foreground" : "text-foreground"}`}>{item.title}</span>
        {label && <span className={`shrink-0 text-sm ${done ? "font-medium text-good" : "text-muted-foreground"}`}>{label}</span>}
        {!done && (
          <ChevronDown className={`h-5 w-5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
        )}
      </button>

      {open && !done && (
        <div id={bodyId} className="space-y-4 px-4 pb-5 sm:px-5">
          {skipped ? (
            <p className="text-sm text-muted-foreground">You told us you don&apos;t use this.</p>
          ) : (
            <>
              {item.note && <p className="rounded-[10px] bg-muted px-3 py-2 text-sm text-foreground">{item.note}</p>}
              {item.ready ? (
                <ol className="list-decimal space-y-2 pl-5 text-[15px] leading-relaxed text-foreground marker:text-muted-foreground">
                  {item.steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              ) : (
                item.steps.map((s) => (
                  <p key={s} className="text-[15px] leading-relaxed text-foreground">
                    {s}
                  </p>
                ))
              )}
              {item.copyValue && <CopyButton value={item.copyValue} />}
              {item.helpUrl && (
                <a
                  href={item.helpUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-[color:var(--client-accent)] underline-offset-2 hover:underline"
                >
                  {item.item === "WORDPRESS" ? "WordPress help page" : "Google’s help page"}
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                </a>
              )}
            </>
          )}

          {showAdsField && (
            <form onSubmit={sendAds} className="space-y-2">
              <label htmlFor={`${bodyId}-ads`} className="block text-sm font-medium text-foreground">
                Your Google Ads customer ID{item.adsMode === "email" ? " (optional)" : ""}
              </label>
              <p className="text-sm text-muted-foreground">
                {item.adsCustomerId ? `We have ${item.adsCustomerId}. ` : ""}It&apos;s the 10-digit number at the top right of Google Ads.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id={`${bodyId}-ads`}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="123-456-7890"
                  value={adsId}
                  onChange={(e) => setAdsId(e.target.value)}
                  required={item.adsMode === "manager"}
                  className={INPUT}
                />
                <button type="submit" disabled={pending || !adsId.trim()} className={ACCENT_BTN}>
                  {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                  Send
                </button>
              </div>
            </form>
          )}

          {showWpForm && (
            <form onSubmit={sendWp} className="space-y-3" autoComplete="off">
              {(
                [
                  ["siteUrl", "Website address", "example.com", "url", "text"],
                  ["username", "WordPress username", "", "text", "text"],
                  ["appPassword", "Application password", "xxxx xxxx xxxx xxxx", "text", "password"],
                ] as const
              ).map(([key, text, placeholder, inputMode, type]) => (
                <div key={key} className="space-y-1.5">
                  <label htmlFor={`${bodyId}-${key}`} className="block text-sm font-medium text-foreground">
                    {text}
                  </label>
                  <input
                    id={`${bodyId}-${key}`}
                    type={type}
                    inputMode={inputMode}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder={placeholder}
                    value={wp[key]}
                    onChange={(e) => setWp((w) => ({ ...w, [key]: e.target.value }))}
                    required
                    className={INPUT}
                  />
                </div>
              ))}
              <button type="submit" disabled={pending} className={`${ACCENT_BTN} w-full sm:w-auto`}>
                {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                Check
              </button>
            </form>
          )}

          {error && (
            <p role="alert" className="text-sm font-medium text-bad">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {showCheck && (
              <button type="button" disabled={pending} onClick={() => run(() => checkAccessNow(token, item.item))} className={ACCENT_BTN}>
                {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                I&apos;ve done this, check now
              </button>
            )}
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => skipAccessItem(token, item.item, !skipped))}
              className={QUIET_BTN}
            >
              {skipped ? "Undo" : "I don't use this"}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
