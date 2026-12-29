// One message of a build's chat: who wrote it, its text and pictures, and for a reply that is still going
// its last status line and Stop. A finished one says which of its files weren't saved.
import { Loader2, Square } from "lucide-react";
import { Markdown } from "@/components/agency-agents/Markdown";
import { UsageLine } from "@/components/agency-agents/UsageLine";
import { replyPlaceholder, type LiveRun } from "@/components/agency-agents/chat-state";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { WebsiteMessageView } from "@/lib/websites/read";
import { MessageFiles } from "./BuildFiles";
import { notSavedLines } from "./labels";

const By = ({ children }: { children: string }) => <p className="mb-1 px-1 text-xs font-medium text-muted-foreground">{children}</p>;

export function BuildMessage({
  m,
  live,
  stopping,
  onStop,
}: {
  m: WebsiteMessageView;
  /** The run being followed, when it is this message's. */
  live: LiveRun | null;
  stopping: boolean;
  onStop: () => void;
}) {
  if (m.role === "USER") {
    return (
      <div className="flex flex-col items-end">
        <By>{m.by ?? "Team member"}</By>
        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-primary/10 px-4 py-2.5 text-sm text-foreground">{m.content}</div>
      </div>
    );
  }

  const active = m.status === "QUEUED" || m.status === "RUNNING";
  const failed = m.status === "FAILED" || m.status === "STOPPED";
  // The saved text runs a little behind the stream, except when the stream was joined late.
  const text = active && live && live.text.length > m.content.length ? live.text : m.content;

  const notSaved = active ? [] : notSavedLines(m.statusLines);

  return (
    <div className="flex flex-col items-start">
      <By>Website agent</By>
      <div className="max-w-full rounded-2xl border border-border bg-card px-4 py-2.5 text-sm text-foreground sm:max-w-[85%]">
        {text ? <Markdown>{text}</Markdown> : !active && !failed && m.files.length === 0 ? <p className="text-muted-foreground">No reply.</p> : null}
        {active && (
          <div className={cn("flex items-center gap-2 text-xs text-muted-foreground", text && "mt-2")}>
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
            <span className="min-w-0 flex-1 truncate" aria-live="polite">
              {live?.statusLine ?? m.statusLines.at(-1) ?? replyPlaceholder(m.status)}
            </span>
            <Button type="button" size="sm" variant="ghost" className="h-10 px-2 sm:h-7" onClick={onStop} disabled={stopping}>
              <Square className="h-3 w-3" aria-hidden /> Stop
            </Button>
          </div>
        )}
        {failed && <p className={cn("text-xs text-bad", text && "mt-2")}>{m.error || "The agent stopped before finishing. Please try again."}</p>}
        {m.files.length > 0 && <MessageFiles files={m.files} />}
        {notSaved.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
            {notSaved.map((line, i) => (
              <li key={i} className="break-words">
                {line}
              </li>
            ))}
          </ul>
        )}
      </div>
      {!active && m.usage && (
        <div className="mt-1.5">
          <UsageLine usage={m.usage} />
        </div>
      )}
    </div>
  );
}
