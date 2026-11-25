// Every provider call goes through here: a timeout, JSON parsing, and one error
// type with four kinds. AUTH means the stored login no longer works, so the
// caller marks the connection "Reconnect <provider>".

export type SocialErrorKind = "AUTH" | "LIMIT" | "PERMISSION" | "OTHER";

export class SocialError extends Error {
  constructor(
    public kind: SocialErrorKind,
    public status: number,
    message: string
  ) {
    super(message);
    this.name = "SocialError";
  }
}

/** The provider's own error text, best effort, short. */
function providerText(body: unknown): string {
  if (!body || typeof body !== "object") return typeof body === "string" ? body : "";
  const b = body as Record<string, unknown>;
  const pick = (v: unknown): string =>
    typeof v === "string" ? v : v && typeof v === "object" ? pick((v as Record<string, unknown>).message ?? (v as Record<string, unknown>).detail) : "";
  const errs = Array.isArray(b.errors) ? b.errors : null;
  return (
    pick(b.message) ||
    pick(b.error_description) ||
    pick(b.detail) ||
    (errs?.length ? pick(errs[0]) || pick((errs[0] as Record<string, unknown>)?.title) : "") ||
    pick(b.error) ||
    pick(b.title)
  );
}

export function socialErrorFrom(label: string, status: number, body: unknown): SocialError {
  const text = providerText(body);
  const code = typeof (body as { error?: unknown })?.error === "string" ? (body as { error: string }).error : "";
  if (status === 401 || code === "invalid_grant" || code === "invalid_token") return new SocialError("AUTH", status, `Reconnect ${label}`);
  if (status === 429) return new SocialError("LIMIT", status, `${label}'s posting limit is reached. Try again later.`);
  if (status === 403) return new SocialError("PERMISSION", status, `${label} refused: ${text || "no permission"}`.slice(0, 200));
  return new SocialError("OTHER", status, `${label} said: ${text || `request failed (${status})`}`.slice(0, 200));
}

type Opts = {
  method?: string;
  token?: string;
  headers?: Record<string, string>;
  json?: unknown;
  form?: Record<string, string>;
  body?: BodyInit;
  basic?: { user: string; pass: string };
  timeoutMs?: number;
};

/** fetch → parsed body (JSON, else text) + headers; non-2xx throws a SocialError. */
export async function socialFetch<T>(label: string, url: string, o: Opts = {}): Promise<{ body: T; headers: Headers }> {
  const headers: Record<string, string> = { Accept: "application/json", ...o.headers };
  if (o.token) headers.Authorization = `Bearer ${o.token}`;
  if (o.basic) headers.Authorization = `Basic ${Buffer.from(`${o.basic.user}:${o.basic.pass}`).toString("base64")}`;
  let body: BodyInit | undefined = o.body;
  if (o.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(o.json);
  } else if (o.form) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(o.form).toString();
  }
  const res = await fetch(url, { method: o.method ?? (body ? "POST" : "GET"), headers, body, signal: AbortSignal.timeout(o.timeoutMs ?? 20_000) });
  const raw = await res.text();
  let parsed: unknown = raw;
  try {
    parsed = raw ? JSON.parse(raw) : {};
  } catch {
    /* keep text */
  }
  if (!res.ok) throw socialErrorFrom(label, res.status, parsed);
  return { body: parsed as T, headers: res.headers };
}

/** Standard OAuth 2 token response → TokenSet. */
export function tokenSetFrom(b: { access_token?: string; refresh_token?: string; expires_in?: number | string }, label: string) {
  if (!b.access_token) throw new SocialError("OTHER", 200, `${label} didn't return a token`);
  const exp = b.expires_in == null ? null : Number(b.expires_in);
  return { accessToken: b.access_token, refreshToken: b.refresh_token ?? null, expiresIn: Number.isFinite(exp) ? exp : null };
}

/** Plain paragraphs (blank-line separated) → safe HTML paragraphs. */
export function textToHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}

/** Body for a syndication blog: the summary, then a link back to the full post. */
export function syndicationHtml(text: string, link: string | null, title?: string | null): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const more = link ? `\n<p>Read the full article: <a href="${esc(link)}">${esc(title || link)}</a></p>` : "";
  return textToHtml(text) + more;
}
