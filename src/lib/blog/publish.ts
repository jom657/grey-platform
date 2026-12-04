import sharp from "sharp";
import { Prisma, type BlogPostStatus, type BlogVideo, type SocialChannel, type SocialPostStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getOrCreateBlogConfig, getBlogWpCreds } from "@/lib/blog/config";
import { wpUploadMedia, wpCreatePost, wpDetectSeoPlugin, type WpCreds } from "@/lib/wordpress/client";
import { parseMedia, renderBlogHtml, type MediaItem } from "@/lib/blog/media";
import { videoBlockHtml, insertVideoBlock } from "@/lib/blog/video/embed";
import { downloadFile } from "@/lib/blog/video/drive";
import { renderDesignedPost } from "@/lib/blog/template/post";
import { asWordPressHtmlBlock } from "@/lib/blog/template/render";
import { fetchFullImage } from "@/lib/photos/drive";
import { driveDirectUrl } from "@/lib/gbp/media";
import { getConnector } from "@/lib/blog/channels";
import { publicMediaUrl } from "@/lib/meta/public-media";
import { deliverPostToDrive, driveDeliveryOn } from "@/lib/blog/drive-delivery";

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Where to publish in one click. Channels without a connector are ignored (they are Copy-only). */
export type PublishTargets = { wordpress: boolean; channels: SocialChannel[]; drive?: boolean | "force" };
export type PublishResult = { ok: true; status: BlogPostStatus } | { ok: false; error: string };

/**
 * Post status from what has been attempted. Targets the user hasn't published
 * yet (PENDING socials, WordPress never tried) don't count as failures.
 *   nothing tried → PENDING_APPROVAL · any failure → PARTIAL (or FAILED if nothing worked) · else PUBLISHED
 */
export function rollupStatus(
  wp: "published" | "failed" | "untried",
  social: { status: SocialPostStatus }[],
  drive: "delivered" | "failed" | "untried" = "untried"
): BlogPostStatus {
  const ok = (wp === "published" ? 1 : 0) + (drive === "delivered" ? 1 : 0) + social.filter((s) => s.status === "PUBLISHED").length;
  const bad = (wp === "failed" ? 1 : 0) + (drive === "failed" ? 1 : 0) + social.filter((s) => s.status === "FAILED").length;
  if (ok === 0 && bad === 0) return "PENDING_APPROVAL";
  if (bad > 0) return ok > 0 ? "PARTIAL" : "FAILED";
  return "PUBLISHED";
}

/**
 * Uploads the body photos + graphics to the WordPress media library (resized to
 * 2048px JPEG; sharp drops all camera metadata, so no customer GPS/EXIF leaks).
 * Each upload is saved on the post at once, so a retry never uploads twice. A
 * failed image is left out of the body with a warning.
 */
async function uploadBodyMedia(
  postId: string,
  creds: WpCreds,
  slug: string,
  items: MediaItem[],
  warnings: string[],
  clientAccountId: string
): Promise<MediaItem[]> {
  const out = [...items];
  for (let i = 0; i < out.length; i++) {
    const m = out[i];
    if (m.kind === "video" || m.wpUrl || !m.driveFileId) continue;
    try {
      const bytes = await sharp(await fetchFullImage(m.driveFileId, { clientAccountId }))
        .rotate()
        .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 85, mozjpeg: true })
        .toBuffer();
      const up = await wpUploadMedia(creds, bytes, `${slug}-${m.n}.jpg`, { altText: m.alt, caption: m.caption ?? "", title: m.alt });
      out[i] = { ...m, wpMediaId: up.id, wpUrl: up.url };
      await prisma.blogPost.update({ where: { id: postId }, data: { media: out as unknown as Prisma.InputJsonValue } });
    } catch (e) {
      warnings.push(`Body image "${m.alt}" not uploaded (${msg(e)})`);
    }
  }
  return out;
}

/**
 * The post's READY video → the client's WordPress media library (MP4 + poster),
 * saved on the job at once so a retry never uploads twice. Returns the video
 * block for the body, or null (no video, or the upload failed: warning only).
 */
async function uploadBlogVideo(video: BlogVideo | null, creds: WpCreds, slug: string, warnings: string[]): Promise<string | null> {
  if (!video || video.status !== "READY" || !video.driveFileId) return null;
  const title = video.title ?? "Video";
  try {
    let { wpUrl, posterWpUrl } = video;
    if (!wpUrl) {
      const up = await wpUploadMedia(creds, await downloadFile(video.driveFileId, { clientAccountId: video.clientAccountId }), `${slug}-video.mp4`, { altText: title, caption: "", title }, "video/mp4");
      wpUrl = up.url;
      await prisma.blogVideo.update({ where: { id: video.id }, data: { wpMediaId: up.id, wpUrl } });
    }
    if (!posterWpUrl && video.thumbDriveFileId) {
      try {
        const bytes = await sharp(await fetchFullImage(video.thumbDriveFileId, { clientAccountId: video.clientAccountId })).rotate().jpeg({ quality: 85 }).toBuffer();
        posterWpUrl = (await wpUploadMedia(creds, bytes, `${slug}-video-poster.jpg`, { altText: title, caption: "", title })).url;
        await prisma.blogVideo.update({ where: { id: video.id }, data: { posterWpUrl } });
      } catch (e) {
        warnings.push(`Video poster not uploaded (${msg(e)})`);
      }
    }
    return videoBlockHtml({ url: wpUrl, posterUrl: posterWpUrl, title });
  } catch (e) {
    warnings.push(`Video not uploaded, the post went out without it (${msg(e)})`);
    return null;
  }
}

/**
 * The featured image URL handed to connectors: a signed MagnetOS URL serving a
 * clean JPEG (Instagram and GBP download it themselves). Falls back to the
 * Drive link when the app isn't on public https (local dev).
 */
function featuredImageUrl(post: { id: string; imageDriveFileId: string | null }): string | null {
  if (!post.imageDriveFileId) return null;
  try {
    return publicMediaUrl("image", post.id);
  } catch {
    return driveDirectUrl(post.imageDriveFileId);
  }
}

async function publishChannel(
  s: { id: string; channel: SocialChannel; text: string },
  ctx: { clientAccountId: string; link: string | null; imageUrl: string | null; title: string | null }
): Promise<SocialPostStatus> {
  const connector = getConnector(s.channel);
  if (!connector) return "MANUAL";
  try {
    const r = await connector.publish({ clientAccountId: ctx.clientAccountId, text: s.text, link: ctx.link, imageUrl: ctx.imageUrl, title: ctx.title });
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
  const post = await prisma.blogPost.findUnique({ where: { id }, include: { socialPosts: true, video: true } });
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
          const bytes = await sharp(await fetchFullImage(post.imageDriveFileId, { clientAccountId: post.clientAccountId })).rotate().jpeg({ quality: 85 }).toBuffer();
          featuredMediaId = (
            await wpUploadMedia(creds, bytes, `${post.slug}.jpg`, { altText: post.title, caption: "", title: post.title })
          ).id;
        } catch (e) {
          warnings.push(`Featured image not uploaded (${msg(e)})`);
        }
      }
      const media = await uploadBodyMedia(id, creds, post.slug, parseMedia(post.media), warnings, post.clientAccountId);
      const videoBlock = await uploadBlogVideo(post.video, creds, post.slug, warnings);
      // Template post: the agency layout, as ONE Custom HTML block (no wpautop damage).
      const designed = await renderDesignedPost(post, "wordpress", { media, afterFirstSection: videoBlock, config });
      let html: string;
      if (designed) {
        if (designed.warning) warnings.push(designed.warning);
        html = asWordPressHtmlBlock(designed.html);
      } else {
        html = renderBlogHtml(post.html, media, { mode: "wordpress" });
        if (videoBlock) html = insertVideoBlock(html, videoBlock);
      }
      const seo = await wpDetectSeoPlugin(creds).catch(() => null);
      const wp = await wpCreatePost(creds, {
        title: post.title,
        slug: post.slug,
        html,
        excerpt: post.metaDescription,
        categoryId: config.wpCategoryId,
        featuredMediaId,
        seo,
      });
      if (!wp.metaSet) warnings.push("Meta description not set in the SEO plugin, add it in WordPress");
      if (html.includes("maps/embed") && wp.content !== null && wp.content !== undefined && !wp.content.includes("maps/embed"))
        warnings.push("WordPress removed the map (the WordPress user can't post iframes)");
      wpUrl = wp.url;
      error = null;
      wpState = "published";
      await prisma.blogPost.update({ where: { id }, data: { wpPostId: wp.id, wpUrl: wp.url, error: null } });
    } catch (e) {
      error = msg(e);
      wpState = "failed";
    }
  }

  // Drive runs after WordPress (even when it failed) and before the socials. It never throws.
  let driveState: "delivered" | "failed" | "untried" = post.driveDeliveredAt ? "delivered" : post.driveError ? "failed" : "untried";
  if (targets.drive && (targets.drive === "force" || !post.driveDeliveredAt)) {
    try {
      const d = await deliverPostToDrive(id);
      if (d.ok) {
        driveState = "delivered";
        warnings.push(...(d.warnings ?? []));
      } else {
        driveState = "failed";
      }
    } catch (e) {
      driveState = "failed";
      console.error("[blog-publish] drive delivery threw:", msg(e));
      await prisma.blogPost
        .update({ where: { id }, data: { driveError: "Drive delivery failed. Try again.", driveDeliveredAt: null } })
        .catch(() => {});
    }
  }

  const wpBlocked = targets.wordpress && wpState === "failed";
  const imageUrl = featuredImageUrl(post);
  const finals: { status: SocialPostStatus }[] = [];
  for (const s of post.socialPosts) {
    const chosen = targets.channels.includes(s.channel) && (s.status === "PENDING" || s.status === "FAILED");
    if (!chosen || wpBlocked) {
      finals.push({ status: s.status });
      continue;
    }
    finals.push({ status: await publishChannel(s, { clientAccountId: post.clientAccountId, link: wpUrl, imageUrl, title: post.title }) });
  }

  // Nothing went out (e.g. no target chosen): keep the post where it was in review.
  const rolled = rollupStatus(wpState, finals, driveState);
  const status = rolled === "PENDING_APPROVAL" ? post.status : rolled;
  const anyLive = wpState === "published" || driveState === "delivered" || finals.some((f) => f.status === "PUBLISHED");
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
  // A publish or retry re-checks this post's health problems (failed publishes) now.
  void import("@/lib/platform-health/after-fix")
    .then((m) => m.reconcileAfterFix([`publish:blog:${id}`, ...post.socialPosts.map((s) => `publish:social:${s.id}`)]))
    .catch(() => {});
  // The video channels ticked in the Post video dialog that waited for the live post.
  if (wpState === "published" && post.video?.autoShareChannels.length) {
    void import("@/lib/blog/video-posts")
      .then((m) => m.runRememberedVideoPosts(id))
      .catch((e) => console.error("[blog-publish] posting the video failed:", msg(e)));
  }
  return { ok: true, status };
}

/** Everything that can go out: WordPress (when set up) + every connected channel. Used by auto-publish. */
export async function publishBlogPostEverywhere(id: string, opts: { userId?: string; auto?: boolean } = {}): Promise<PublishResult> {
  const post = await prisma.blogPost.findUnique({ where: { id }, include: { socialPosts: { select: { channel: true } } } });
  if (!post) return { ok: false, error: "Post not found" };
  const config = await getOrCreateBlogConfig(post.clientAccountId);
  const creds = getBlogWpCreds(config);
  // Only channels actually connected for this client: an unconnected Facebook /
  // Instagram must not turn every auto-published post into PARTIAL.
  const channels: SocialChannel[] = [];
  for (const s of post.socialPosts) {
    const connector = getConnector(s.channel);
    if (connector && (await connector.isConnected(post.clientAccountId).catch(() => false))) channels.push(s.channel);
  }
  return publishBlogTargets(id, { wordpress: !!creds, channels, drive: driveDeliveryOn(config, !!creds) }, opts);
}
