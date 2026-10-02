import sharp from "sharp";
import type { BlogPostStatus, SocialChannel, SocialPostStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getOrCreateBlogConfig, getBlogWpCreds } from "@/lib/blog/config";
import { wpUploadMedia, wpCreatePost, wpDetectSeoPlugin } from "@/lib/wordpress/client";
import { fetchFullImage } from "@/lib/photos/drive";
import { driveDirectUrl } from "@/lib/gbp/media";
import { getConnector } from "@/lib/blog/channels";

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Where to publish in one click. Channels without a connector are ignored (they are Copy-only). */
export type PublishTargets = { wordpress: boolean; channels: SocialChannel[] };
export type PublishResult = { ok: true; status: BlogPostStatus } | { ok: false; error: string };

/**
 * Post status from what has been attempted. Targets the user hasn't published
 * yet (PENDING socials, WordPress never tried) don't count as failures.
 *   nothing tried → PENDING_APPROVAL · any failure → PARTIAL (or FAILED if nothing worked) · else PUBLISHED
 */
export function rollupStatus(
  wp: "published" | "failed" | "untried",
  social: { status: SocialPostStatus }[]
): BlogPostStatus {
  const ok = (wp === "published" ? 1 : 0) + social.filter((s) => s.status === "PUBLISHED").length;
  const bad = (wp === "failed" ? 1 : 0) + social.filter((s) => s.status === "FAILED").length;
  if (ok === 0 && bad === 0) return "PENDING_APPROVAL";
  if (bad > 0) return ok > 0 ? "PARTIAL" : "FAILED";
  return "PUBLISHED";
}

async function publishChannel(
  s: { id: string; channel: SocialChannel; text: string },
  ctx: { clientAccountId: string; link: string | null; imageUrl: string | null }
): Promise<SocialPostStatus> {
  const connector = getConnector(s.channel);
  if (!connector) return "MANUAL";
  try {
    const r = await connector.publish({ clientAccountId: ctx.clientAccountId, text: s.text, link: ctx.link, imageUrl: ctx.imageUrl });
    await prisma.socialPost.update({
      where: { id: s.id },
      data: { status: "PUBLISHED", externalId: r.externalId, url: r.url ?? null, error: null, publishedAt: new Date() },
    });
    return "PUBLISHED";
  } catch (e) {
    await prisma.socialPost.update({ where: { id: s.id }, data: { status: "FAILED", error: msg(e) } });
    return "FAILED";
  }
}

/**
 * Publish a post to the chosen targets. WordPress goes first when chosen (the
 * social posts then carry its link); if it fails, the chosen socials are NOT
 * attempted so they can go out with the link on retry. Without WordPress the
 * socials go out with no link. Atomic PUBLISHING claim so two clicks (or a
 * click + auto-publish) can't double post; wpPostId is saved the moment
 * WordPress answers, so WordPress is never created twice.
 */
/** Statuses a post can be published from (team review, any client stage, retries). */
const PUBLISHABLE: BlogPostStatus[] = [
  "PENDING_APPROVAL",
  "CLIENT_REVIEW",
  "CHANGES_REQUESTED",
  "APPROVED",
  "PARTIAL",
  "FAILED",
  "PUBLISHED",
];

export async function publishBlogTargets(
  id: string,
  targets: PublishTargets,
  opts: { userId?: string; auto?: boolean } = {}
): Promise<PublishResult> {
  const post = await prisma.blogPost.findUnique({ where: { id }, include: { socialPosts: true } });
  if (!post) return { ok: false, error: "Post not found" };

  const claim = await prisma.blogPost.updateMany({
    where: { id, status: { in: PUBLISHABLE } },
    data: { status: "PUBLISHING" },
  });
  if (claim.count !== 1) return { ok: false, error: "Post is already being published or was rejected" };

  const warnings: string[] = post.warning ? [post.warning] : [];
  let wpUrl = post.wpUrl;
  let error = post.error;
  let wpState: "published" | "failed" | "untried" = post.wpPostId ? "published" : post.error ? "failed" : "untried";

  if (targets.wordpress && !post.wpPostId) {
    const config = await getOrCreateBlogConfig(post.clientAccountId);
    const creds = getBlogWpCreds(config);
    try {
      if (!creds) throw new Error("WordPress is not set up for this client (Blog settings)");
      let featuredMediaId: number | null = null;
      if (post.imageDriveFileId) {
        try {
          // AI images are PNG; wpUploadMedia always sends image/jpeg.
          const bytes = await sharp(await fetchFullImage(post.imageDriveFileId)).rotate().jpeg({ quality: 85 }).toBuffer();
          featuredMediaId = (
            await wpUploadMedia(creds, bytes, `${post.slug}.jpg`, { altText: post.title, caption: "", title: post.title })
          ).id;
        } catch (e) {
          warnings.push(`Featured image not uploaded (${msg(e)})`);
        }
      }
      const seo = await wpDetectSeoPlugin(creds).catch(() => null);
      const wp = await wpCreatePost(creds, {
        title: post.title,
        slug: post.slug,
        html: post.html,
        excerpt: post.metaDescription,
        categoryId: config.wpCategoryId,
        featuredMediaId,
        seo,
      });
      if (!wp.metaSet) warnings.push("Meta description not set in the SEO plugin, add it in WordPress");
      wpUrl = wp.url;
      error = null;
      wpState = "published";
      await prisma.blogPost.update({ where: { id }, data: { wpPostId: wp.id, wpUrl: wp.url, error: null } });
    } catch (e) {
      error = msg(e);
      wpState = "failed";
    }
  }

  const wpBlocked = targets.wordpress && wpState === "failed";
  const imageUrl = post.imageDriveFileId ? driveDirectUrl(post.imageDriveFileId) : null;
  const finals: { status: SocialPostStatus }[] = [];
  for (const s of post.socialPosts) {
    const chosen = targets.channels.includes(s.channel) && (s.status === "PENDING" || s.status === "FAILED");
    if (!chosen || wpBlocked) {
      finals.push({ status: s.status });
      continue;
    }
    finals.push({ status: await publishChannel(s, { clientAccountId: post.clientAccountId, link: wpUrl, imageUrl }) });
  }

  // Nothing went out (e.g. no target chosen): keep the post where it was in review.
  const rolled = rollupStatus(wpState, finals);
  const status = rolled === "PENDING_APPROVAL" ? post.status : rolled;
  const anyLive = wpState === "published" || finals.some((f) => f.status === "PUBLISHED");
  await prisma.blogPost.update({
    where: { id },
    data: {
      status,
      error,
      warning: warnings.length ? [...new Set(warnings)].join("; ") : null,
      ...(anyLive && !post.publishedAt ? { publishedAt: new Date() } : {}),
      ...(opts.userId ? { approvedById: opts.userId } : {}),
      ...(opts.auto ? { autoPublished: true } : {}),
    },
  });
  return { ok: true, status };
}

/** Everything that can go out: WordPress (when set up) + every connected channel. Used by auto-publish. */
export async function publishBlogPostEverywhere(id: string, opts: { userId?: string; auto?: boolean } = {}): Promise<PublishResult> {
  const post = await prisma.blogPost.findUnique({ where: { id }, include: { socialPosts: { select: { channel: true } } } });
  if (!post) return { ok: false, error: "Post not found" };
  const creds = getBlogWpCreds(await getOrCreateBlogConfig(post.clientAccountId));
  return publishBlogTargets(
    id,
    { wordpress: !!creds, channels: post.socialPosts.map((s) => s.channel).filter((c) => getConnector(c)) },
    opts
  );
}
