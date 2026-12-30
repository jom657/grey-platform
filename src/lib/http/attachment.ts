// The headers of a stored file's download. Its name and type come from an agent run, so neither is
// trusted: an attachment, never sniffed or cached.
import { isAgentFileName } from "@/lib/agency-agents/file-name";

const INLINE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

/** Whether the request asks for the file to be shown in the page. */
export const asksInline = (req: Request) => new URL(req.url).searchParams.get("inline") === "1";

/**
 * `inline` is only honoured for a png, jpeg or webp (so a chat can preview an image the agent made).
 * A quoted `filename` only for names in the agent file charset (letters, numbers, `.`, `-`, `_`),
 * else "file"; the real name goes in `filename*` percent-encoded, so no stored name can break out of
 * the header.
 */
export function attachmentHeaders(file: { name: string; mimeType: string; size: number }, inline: boolean): HeadersInit {
  const kind = inline && INLINE_TYPES.has(file.mimeType) ? "inline" : "attachment";
  const plain = isAgentFileName(file.name) ? file.name : "file";
  const encoded = encodeURIComponent(file.name).replace(/['()*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return {
    "Content-Type": MIME.test(file.mimeType) ? file.mimeType : "application/octet-stream",
    "Content-Disposition": `${kind}; filename="${plain}"; filename*=UTF-8''${encoded}`,
    "Content-Length": String(file.size),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  };
}
