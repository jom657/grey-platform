// The files our team uploaded for a client (recordings, documents), read-only, on the client's Setup tab.
// A plain server component: links only, no interaction. Never shows transcript error text.
import { Paperclip } from "lucide-react";
import type { ClientFileView } from "@/lib/team-mcp/files";

export const FILES_SHOWN = 50;

const KIND_LABEL: Record<ClientFileView["kind"], string> = {
  RECORDING: "Recording",
  DOCUMENT: "Document",
  IMAGE: "Image",
  OTHER: "Other",
};

const fmt = (iso: string) => new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });

const LINK = "text-primary underline-offset-2 hover:underline";

export function ClientFilesCard({ files }: { files: ClientFileView[] }) {
  const shown = files.slice(0, FILES_SHOWN);
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center gap-2.5">
        <Paperclip className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-lg font-semibold text-foreground">Files</h2>
      </div>
      {shown.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No files yet. Files your account team uploads for this client appear here.</p>
      ) : (
        <ul className="mt-3 divide-y divide-border/60">
          {shown.map((f) => {
            const recording = f.kind === "RECORDING";
            return (
              <li key={f.id} className="py-2.5 text-sm">
                <p className="line-clamp-2 [overflow-wrap:anywhere] font-medium text-foreground" title={f.name}>{f.name}</p>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground ring-1 ring-inset ring-border">{KIND_LABEL[f.kind]}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{fmt(f.createdAt)}</span>
                  <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1">
                    {recording && f.transcript === "queued" && <span className="text-xs text-muted-foreground">Transcribing…</span>}
                    {recording && f.transcript === "failed" && <span className="text-xs text-destructive">Transcript failed</span>}
                    {recording && f.transcript === "done" && f.transcriptUrl && (
                      <a href={f.transcriptUrl} target="_blank" rel="noopener noreferrer" className={LINK}>Transcript</a>
                    )}
                    {f.driveUrl && (
                      <a href={f.driveUrl} target="_blank" rel="noopener noreferrer" className={LINK}>Open</a>
                    )}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {files.length > FILES_SHOWN && <p className="mt-3 text-xs text-muted-foreground">Showing the {FILES_SHOWN} most recent files.</p>}
    </section>
  );
}
