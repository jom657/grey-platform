// Delivers an approved blog post to the client's Drive: <client root>/Blogs/<YYYY-MM title>/
// holding the post as a Google Doc, "<slug>.html" and images/ (featured.jpg, image-N.jpg).
// Re-delivery reuses the same folder, Doc and file ids (never duplicates, links keep working).
// Nothing is made public. Never throws: failures are stored on the post (driveError).
import sharp from "sharp";
import prisma from "@/lib/prisma";
import { parseMedia, type MediaItem } from "@/lib/blog/media";
import { postToDocx, postToHtmlDocument, type ExportPost } from "@/lib/blog/export";
import {
  GOOGLE_DOC,
  clientDriveRoot,
  downloadFile,
  ensureFolder,
  listChildFiles,
  renameFolder,
  trashFile,
  uploadReplace,
} from "@/lib/blog/video/drive";

export const NO_DRIVE_FOLDER_MESSAGE = "This client has no Drive folder yet. Create it on the client's page first.";

export type DriveDeliveryResult = { ok: true; folderUrl: string; warnings?: string[] } | { ok: false; error: string };

/** "<YYYY-MM> <title>", slashes replaced, at most 100 characters. */
export function driveFolderName(title: string, when: Date): string {
  const ym = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, "0")}`;
  return `${ym} ${title}`.replace(/[\\/]/g, "-").trim().slice(0, 100).trim();
}

/** Drive delivery is always on for a client without WordPress, otherwise it follows the switch. */
export function driveDeliveryOn(config: { deliverToDrive: boolean }, hasWordPress: boolean): boolean {
  return !hasWordPress || config.deliverToDrive;
}

const MARKER = /<p>\s*\[media:(\d+)\]\s*<\/p>/g;
const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The post's plain HTML with each marker swapped for a relative image, a video link, or nothing. */
function htmlWithImages(html: string, media: MediaItem[], fileFor: Map<number, string>): string {
  return html.replace(MARKER, (_m, d: string) => {
    const n = Number(d);
    const item = media.find((m) => m.n === n);
    if (!item) return "";
    if (item.kind === "video") return `<p><a href="https://www.youtube.com/watch?v=${attr(item.youtubeId)}">Watch the video</a></p>`;
    const file = fileFor.get(n);
    return file ? `<img src="images/${file}" alt="${attr(item.alt)}">` : "";
  });
}

/** Markers that have no image (video, failed image) must not show up as literal text in the Doc. */
function stripMarkers(html: string, keep: Set<number>): string {
  return html.replace(MARKER, (m, d: string) => (keep.has(Number(d)) ? m : ""));
}

async function toJpeg(fileId: string, clientAccountId: string): Promise<Buffer> {
  return sharp(await downloadFile(fileId, { clientAccountId }))
    .rotate()
    .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer();
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function deliverPostToDrive(postId: string): Promise<DriveDeliveryResult> {
  const fail = async (error: string): Promise<DriveDeliveryResult> => {
    await prisma.blogPost.update({ where: { id: postId }, data: { driveError: error } }).catch(() => {});
    return { ok: false, error };
  };
  try {
    const post = await prisma.blogPost.findUnique({
      where: { id: postId },
      select: {
        id: true,
        clientAccountId: true,
        title: true,
        slug: true,
        keyword: true,
        metaDescription: true,
        html: true,
        media: true,
        imageDriveFileId: true,
        reviewNotes: true,
        driveFolderId: true,
        driveDocId: true,
        createdAt: true,
        clientAccount: { select: { businessName: true, agency: { select: { brandName: true } } } },
      },
    });
    if (!post) return { ok: false, error: "Post not found." };
    const owner = { clientAccountId: post.clientAccountId };
    const root = await clientDriveRoot(post.clientAccountId);
    if (!root) return await fail(NO_DRIVE_FOLDER_MESSAGE);

    const warnings: string[] = [];
    const media = parseMedia(post.media);

    // Images first (JPEG, camera metadata dropped); one failing never fails the delivery.
    const images = new Map<number, Buffer>();
    for (const m of media) {
      if (m.kind === "video" || !m.driveFileId) continue;
      try {
        images.set(m.n, await toJpeg(m.driveFileId, post.clientAccountId));
      } catch (e) {
        console.error("[blog-drive] image skipped:", errMsg(e));
        warnings.push(`Image "${m.alt}" left out (${errMsg(e)})`);
      }
    }
    let featured: Buffer | null = null;
    if (post.imageDriveFileId) {
      try {
        featured = await toJpeg(post.imageDriveFileId, post.clientAccountId);
      } catch (e) {
        console.error("[blog-drive] featured image skipped:", errMsg(e));
        warnings.push(`Featured image left out (${errMsg(e)})`);
      }
    }

    // Folders
    const blogs = await ensureFolder(root, "Blogs", owner);
    const folderName = driveFolderName(post.title, post.createdAt);
    let folderId: string;
    if (post.driveFolderId) {
      folderId = post.driveFolderId;
      await renameFolder(folderId, folderName, owner);
    } else {
      folderId = await ensureFolder(blogs, folderName, owner);
    }

    // Images
    const fileFor = new Map<number, string>();
    if (images.size || featured) {
      const imagesFolder = await ensureFolder(folderId, "images", owner);
      if (featured) await uploadReplace(imagesFolder, "featured.jpg", "image/jpeg", featured, owner);
      for (const [n, buf] of images) {
        const file = `image-${n}.jpg`;
        await uploadReplace(imagesFolder, file, "image/jpeg", buf, owner);
        fileFor.set(n, file);
      }
    }

    // HTML file
    const base: ExportPost = {
      title: post.title,
      slug: post.slug,
      keyword: post.keyword,
      metaDescription: post.metaDescription,
      html: post.html,
      clientName: post.clientAccount.businessName,
      authorName: post.clientAccount.agency?.brandName ?? null,
    };
    const htmlName = `${post.slug}.html`;
    await uploadReplace(
      folderId,
      htmlName,
      "text/html",
      Buffer.from(postToHtmlDocument({ ...base, html: htmlWithImages(post.html, media, fileFor) }), "utf8"),
      owner
    );
    // Slug changed: the old .html goes to the trash so the folder holds one.
    for (const f of await listChildFiles(folderId, owner)) {
      if (f.name.toLowerCase().endsWith(".html") && f.name !== htmlName) await trashFile(f.id, owner);
    }

    // Google Doc (imported from the Word file; updated in place by id when it exists)
    const docx = await postToDocx(
      { ...base, html: stripMarkers(post.html, new Set(images.keys())) },
      { images, featured }
    );
    const doc = await uploadReplace(
      folderId,
      post.title,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      docx,
      owner,
      { convertTo: GOOGLE_DOC, ...(post.driveDocId ? { fileId: post.driveDocId } : {}) }
    );

    await prisma.blogPost.update({
      where: { id: postId },
      data: { driveFolderId: folderId, driveDocId: doc.id, driveDeliveredAt: new Date(), driveError: null },
    });
    return { ok: true, folderUrl: `https://drive.google.com/drive/folders/${folderId}`, ...(warnings.length ? { warnings } : {}) };
  } catch (e) {
    return await fail(errMsg(e));
  }
}
