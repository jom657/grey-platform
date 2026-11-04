// Instagram publishing through the Page token: create a media container (Meta
// downloads the file from our signed URL), wait until it's FINISHED, publish.
import { graphFetch } from "@/lib/meta/graph";
import { MetaError } from "@/lib/meta/errors";

const PUBLISH_TIMEOUT_MS = 30_000;

export async function createIgContainer(p: { igUserId: string; pageToken: string; params: Record<string, string> }): Promise<string> {
  const r = await graphFetch<{ id?: string }>(`/${p.igUserId}/media`, {
    token: p.pageToken,
    method: "POST",
    params: p.params,
    timeoutMs: PUBLISH_TIMEOUT_MS,
  });
  if (!r.id) throw new MetaError("OTHER", null, "Instagram didn't accept the file, try again");
  return r.id;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Always checks at least once, so timeoutMs: 0 is a single check. PUBLISHED =
 * this container is already live (an earlier publish answered too late).
 */
export async function waitForIgContainer(
  id: string,
  pageToken: string,
  opts: { timeoutMs?: number; intervalMs?: number } = {}
): Promise<"FINISHED" | "IN_PROGRESS" | "PUBLISHED"> {
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const intervalMs = opts.intervalMs ?? 5_000;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const r = await graphFetch<{ status_code?: string }>(`/${id}`, { token: pageToken, params: { fields: "status_code" } });
    if (r.status_code === "PUBLISHED") return "PUBLISHED";
    if (r.status_code === "FINISHED") return "FINISHED";
    if (r.status_code === "ERROR" || r.status_code === "EXPIRED") throw new MetaError("OTHER", null, "Instagram couldn't process this file");
    if (Date.now() + intervalMs > deadline) return "IN_PROGRESS";
    await sleep(intervalMs);
  }
}

export async function publishIgContainer(igUserId: string, pageToken: string, containerId: string): Promise<{ mediaId: string; url: string | null }> {
  const r = await graphFetch<{ id?: string }>(`/${igUserId}/media_publish`, {
    token: pageToken,
    method: "POST",
    params: { creation_id: containerId },
    timeoutMs: PUBLISH_TIMEOUT_MS,
  });
  if (!r.id) throw new MetaError("OTHER", null, "Instagram didn't publish the post, try again");
  const link = await graphFetch<{ permalink?: string }>(`/${r.id}`, { token: pageToken, params: { fields: "permalink" } }).catch(() => ({
    permalink: undefined,
  }));
  return { mediaId: r.id, url: link.permalink ?? null };
}
