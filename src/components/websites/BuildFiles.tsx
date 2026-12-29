// The files of a website build, in a message and in the panel: a picture opens full size in a new tab,
// every other file downloads (both from /api/websites/files/<id>, for our team only).
import { useSyncExternalStore } from "react";
import { ImageIcon, Paperclip } from "lucide-react";
import { fileSizeLabel } from "@/components/agency-agents/chat-state";
import type { WebsiteFileView } from "@/lib/websites/read";
import { savedOn } from "./labels";

// The types the file route shows in the page; a file's type comes from its name (mimeTypeFor).
const isPicture = (name: string) => /\.(png|jpe?g|webp)$/i.test(name);

const fileUrl = (id: string) => `/api/websites/files/${encodeURIComponent(id)}`;
const pictureUrl = (id: string) => `${fileUrl(id)}?inline=1`;

const subscribeNever = () => () => {};

/** UTC while rendering on the server and hydrating, so both write the same day; then the reader's own time zone. */
function useTimeZone(): string | undefined {
  return useSyncExternalStore(subscribeNever, () => undefined, () => "UTC");
}

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** One line per file; the whole line is the link. */
export function FileList({ files, withDate = false }: { files: WebsiteFileView[]; withDate?: boolean }) {
  const timeZone = useTimeZone();
  return (
    <ul>
      {files.map((f) => {
        const picture = isPicture(f.name);
        const Icon = picture ? ImageIcon : Paperclip;
        return (
          <li key={f.id}>
            <a
              href={picture ? pictureUrl(f.id) : fileUrl(f.id)}
              {...(picture ? { target: "_blank", rel: "noopener noreferrer" } : { download: true })}
              className={`group flex min-h-10 items-center gap-2 rounded-md py-1 text-xs ${FOCUS}`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-primary group-hover:underline" title={f.name}>
                  {f.name}
                </span>
                <span className="block text-muted-foreground tabular-nums">
                  {fileSizeLabel(f.size)}
                  {withDate && ` · ${savedOn(f.createdAt, timeZone)}`}
                </span>
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** The files of one reply: pictures to look at (a tall page shows its top), then the rest as downloads. */
export function MessageFiles({ files }: { files: WebsiteFileView[] }) {
  const pictures = files.filter((f) => isPicture(f.name));
  const others = files.filter((f) => !isPicture(f.name));
  return (
    <div className="mt-3 space-y-2">
      {pictures.length > 0 && (
        <div className="flex flex-wrap items-start gap-2">
          {pictures.map((f) => (
            <a
              key={f.id}
              href={pictureUrl(f.id)}
              target="_blank"
              rel="noopener noreferrer"
              title={`${f.name}, opens full size in a new tab`}
              className={`block max-h-96 min-h-10 min-w-10 max-w-80 overflow-hidden rounded-xl border border-border bg-muted/50 ${FOCUS}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a stored run file served by our own route */}
              <img src={pictureUrl(f.id)} alt={f.name} loading="lazy" className="h-auto max-w-full" />
            </a>
          ))}
        </div>
      )}
      {others.length > 0 && <FileList files={others} />}
    </div>
  );
}
