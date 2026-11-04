// Mark as posted: a manual channel (LinkedIn / X / Pinterest) the team posted by
// hand gets its link, so it shows live and counts as a placement. Undo only for
// rows a person marked, never for posts MagnetOS sent through an API.
import prisma from "@/lib/prisma";

type Result = { ok: true } | { ok: false; error: string };

function httpsUrl(raw: string): string | null {
  const s = raw.trim();
  try {
    const u = new URL(s);
    return u.protocol === "https:" && u.hostname ? s : null;
  } catch {
    return null;
  }
}

export async function markSocialPosted(socialPostId: string, url: string, userId: string): Promise<Result> {
  const link = httpsUrl(url);
  if (!link) return { ok: false, error: "Paste the https link to the post" };
  const now = new Date();
  const r = await prisma.socialPost.updateMany({
    where: { id: socialPostId, status: "MANUAL" },
    data: { status: "PUBLISHED", url: link, publishedAt: now, markedPostedById: userId, markedPostedAt: now },
  });
  return r.count === 1 ? { ok: true } : { ok: false, error: "This channel isn't waiting to be posted by hand" };
}

export async function unmarkSocialPosted(socialPostId: string): Promise<Result> {
  const r = await prisma.socialPost.updateMany({
    where: { id: socialPostId, status: "PUBLISHED", markedPostedById: { not: null } },
    data: { status: "MANUAL", url: null, publishedAt: null, markedPostedById: null, markedPostedAt: null },
  });
  return r.count === 1 ? { ok: true } : { ok: false, error: "Only links added by hand can be removed" };
}
