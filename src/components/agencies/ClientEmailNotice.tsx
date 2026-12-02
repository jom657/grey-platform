import { CalendarClock, MailCheck, MailX } from "lucide-react";
import { clientEmailNoticeText, type ClientEmailState } from "@/lib/agencies/client-email-notice";
import { cn } from "@/lib/utils";

/**
 * Where an agency's client email stands (Task E2), on its agency page (team)
 * and in its portal (agency staff). Semantic tokens only, light and dark.
 * - SCHEDULED: the 7-day notice ("Your clients will start receiving updates in
 *   your name on <date>").
 * - ON: a quiet confirmation.
 * - NOT_READY: shown on the team's agency page only (`showNotReady`), with what
 *   is missing; the portal stays silent.
 */
export function ClientEmailNotice({
  state,
  showNotReady = false,
  className,
}: {
  state: ClientEmailState;
  showNotReady?: boolean;
  className?: string;
}) {
  if (state.state === "NOT_READY" && !showNotReady) return null;
  const Icon = state.state === "SCHEDULED" ? CalendarClock : state.state === "ON" ? MailCheck : MailX;
  const title =
    state.state === "SCHEDULED"
      ? clientEmailNoticeText(state.startsAt)
      : state.state === "ON"
        ? "Your clients receive updates in your name"
        : "Client email is off";
  const detail =
    state.state === "SCHEDULED"
      ? "Automatic emails (task emails, client updates, email replies, notifications and digests) start then, from your sender and with your brand. Sign-in codes, password resets and invites your team sends go out already."
      : state.state === "ON"
        ? `Since ${state.startsAt.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })}.`
        : `${state.reason}. Automatic client emails (task emails, client updates, email replies, notifications and digests) turn on 7 days after the agency has a sender (its own Gmail or the platform account) and a client reply-to email. Sign-in codes and invites only need the sender.`;

  return (
    <div
      role="status"
      data-testid="client-email-notice"
      className={cn(
        "flex items-start gap-3 rounded-xl border px-4 py-3",
        state.state === "SCHEDULED" && "border-primary/30 bg-primary/8",
        state.state === "ON" && "border-border/60 bg-card",
        state.state === "NOT_READY" && "border-border/60 bg-muted/40",
        className,
      )}
    >
      <Icon
        className={cn("mt-0.5 h-4 w-4 shrink-0", state.state === "SCHEDULED" ? "text-primary" : "text-muted-foreground")}
        aria-hidden
      />
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>
      </div>
    </div>
  );
}
