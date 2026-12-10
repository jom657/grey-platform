// Images an approved agent action posts (W3 Task 8; Task 9 uses it for social posts): the run's image
// is re-encoded (rotated upright, at most 2048 px, JPEG quality 85, metadata dropped) and saved to the
// client's Drive under <client Drive root>/AI agents/<folder>/, then shared with anyone who has the
// link so Google (or a social network) can fetch it by URL.
//
// Whose Drive (grey-label rule 1): ensureFolder / uploadReplace run on getClientDrive (the agency's
// own Drive login, then the grey account, else refused). The writes carry reason `agent-deliverable`,
// so under OUTBOUND_MODE off/test they pass only with AGENTS=on (outbound.ts). An allowlisted test
// post with an image therefore also needs AGENTS=on.
import sharp from "sharp";
import type { OutboundOpts } from "@/lib/platform/outbound";
import { NO_DRIVE_FOLDER_MESSAGE } from "@/lib/blog/drive-delivery";
import { clientDriveRoot, ensureFolder, shareAnyoneReader, uploadReplace } from "@/lib/blog/video/drive";
import { driveDirectUrl } from "@/lib/gbp/media";

export type PostImageFolder = "Business Profile images" | "Social images";

/** A refusal staff can read as it is (wrong image type, no Drive folder). */
export class PostImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PostImageError";
  }
}

export const POST_IMAGE_TYPES_MESSAGE = "Only PNG, JPEG or WebP images can be posted.";

const ACCEPTED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const AGENTS_FOLDER = "AI agents";
const MAX_SIDE = 2048;
const AGENT_DELIVERABLE: OutboundOpts = { reason: "agent-deliverable" };

/** The saved file's name: the run file's name with a .jpg extension. */
function jpegName(name: string): string {
  const base = name.replace(/\.[^.]*$/, "");
  return `${base || "image"}.jpg`;
}

/**
 * Saves one image for a post and returns its Drive id and a direct-content URL. Saving the same name
 * again replaces that file's content (same id), so a retried approval doesn't leave copies.
 */
export async function savePostImage(
  clientAccountId: string,
  image: { name: string; mimeType: string; data: Buffer },
  folder: PostImageFolder,
): Promise<{ driveFileId: string; publicUrl: string }> {
  if (!ACCEPTED_TYPES.has(image.mimeType.toLowerCase())) throw new PostImageError(POST_IMAGE_TYPES_MESSAGE);
  const root = await clientDriveRoot(clientAccountId);
  if (!root) throw new PostImageError(NO_DRIVE_FOLDER_MESSAGE);

  const jpeg = await sharp(image.data)
    .rotate()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();

  const owner = { clientAccountId };
  const agents = await ensureFolder(root, AGENTS_FOLDER, owner, false, AGENT_DELIVERABLE);
  const dest = await ensureFolder(agents, folder, owner, false, AGENT_DELIVERABLE);
  const { id } = await uploadReplace(dest, jpegName(image.name), "image/jpeg", jpeg, owner, AGENT_DELIVERABLE);
  try {
    await shareAnyoneReader(id, owner, AGENT_DELIVERABLE);
  } catch (err) {
    // Best effort: a file in an already-shared folder can still be fetched.
    console.warn(`[post-images] sharing ${id} failed:`, err instanceof Error ? err.message : String(err));
  }
  return { driveFileId: id, publicUrl: driveDirectUrl(id) };
}
