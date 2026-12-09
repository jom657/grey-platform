import type { SocialChannel } from "@prisma/client";
import { BLOG_LIMITS, CHANNEL_LIMITS } from "@/lib/blog/constants";
import { topicStatusAfterReject } from "@/lib/blog/tracker";
import { cleanCopy, type BlogDb, type BlogResult } from "@/lib/blog/topic-actions";

/** Edit a draft's title, meta description and social texts, as long as they aren't live yet. */
export async function updateBlogDraftWith(
  db: BlogDb,
  id: string,
  patch: { title?: string; metaDescription?: string; social?: Partial<Record<SocialChannel, string>> },
): Promise<BlogResult> {
  const post = await db.blogPost.findFirst({
    where: { id },
    include: { socialPosts: { select: { id: true, channel: true, status: true } } },
  });
  if (!post) return { ok: false, error: "Not found" };
  if (post.status === "PUBLISHING" || post.status === "REJECTED") return { ok: false, error: "This post can't be edited right now" };
  // Title / meta are editable until the post is on WordPress; each social text until that channel is posted.
  if ((patch.title !== undefined || patch.metaDescription !== undefined) && post.wpPostId)
    return { ok: false, error: "The blog is already on WordPress, edit it there" };

  const data: { title?: string; metaDescription?: string } = {};
  if (patch.title !== undefined) {
    const t = cleanCopy(patch.title);
    if (!t || t.length > BLOG_LIMITS.titleMax) return { ok: false, error: `Title must be 1-${BLOG_LIMITS.titleMax} characters` };
    data.title = t;
  }
  if (patch.metaDescription !== undefined) {
    const m = cleanCopy(patch.metaDescription);
    if (m.length < BLOG_LIMITS.metaMin || m.length > BLOG_LIMITS.metaMax)
      return { ok: false, error: `Meta description must be ${BLOG_LIMITS.metaMin}-${BLOG_LIMITS.metaMax} characters` };
    data.metaDescription = m;
  }
  const socialUpdates: { id: string; text: string }[] = [];
  for (const [ch, raw] of Object.entries(patch.social ?? {}) as [SocialChannel, string][]) {
    const row = (post.socialPosts as { id: string; channel: SocialChannel; status: string }[]).find((s) => s.channel === ch);
    if (!row) continue;
    if (row.status === "PUBLISHED") return { ok: false, error: `${ch} is already posted` };
    const text = cleanCopy(raw);
    if (!text) return { ok: false, error: `${ch} text can't be empty` };
    if (text.length > CHANNEL_LIMITS[ch]) return { ok: false, error: `${ch} text must be at most ${CHANNEL_LIMITS[ch]} characters` };
    socialUpdates.push({ id: row.id, text });
  }
  if (Object.keys(data).length) await db.blogPost.update({ where: { id }, data });
  for (const s of socialUpdates) await db.socialPost.update({ where: { id: s.id }, data: { text: s.text } });
  return { ok: true };
}

/** Reject a draft that isn't published anywhere, and put its topic back where it belongs. */
export async function rejectBlogPostWith(db: BlogDb, id: string, note: string, userId: string): Promise<BlogResult> {
  const post = await db.blogPost.findFirst({
    where: { id },
    select: { id: true, status: true, topicId: true, wpPostId: true, driveDeliveredAt: true, socialPosts: { select: { status: true } } },
  });
  if (!post) return { ok: false, error: "Not found" };
  const live = !!post.wpPostId || !!post.driveDeliveredAt || (post.socialPosts as { status: string }[]).some((s) => s.status === "PUBLISHED");
  if (live || post.status === "PUBLISHING" || post.status === "REJECTED")
    return { ok: false, error: "Only posts that haven't been published anywhere can be rejected" };
  // Atomic: only while nothing is live and the post isn't already rejected or publishing.
  const claim = await db.blogPost.updateMany({
    where: {
      id,
      status: { notIn: ["PUBLISHING", "REJECTED"] },
      wpPostId: null,
      driveDeliveredAt: null,
      socialPosts: { none: { status: "PUBLISHED" } },
    },
    data: { status: "REJECTED", note: note.trim() || null, approvedById: userId },
  });
  if (claim.count !== 1) return { ok: false, error: "Already handled" };
  if (post.topicId) {
    const topic = await db.blogTopic.findFirst({ where: { id: post.topicId }, select: { source: true, serpScore: true } });
    if (topic) await db.blogTopic.update({ where: { id: post.topicId }, data: { status: topicStatusAfterReject(topic) } });
  }
  return { ok: true };
}
