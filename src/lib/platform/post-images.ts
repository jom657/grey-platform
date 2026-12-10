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
export const POST_IMAGE_TOO_LARGE_MESSAGE = "That image is too large to post.";

const ACCEPTED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
/** What the bytes must really be (sharp sniffs the content; the declared type alone isn't trusted). */
const ACCEPTED_FORMATS = new Set(["png", "jpeg", "webp"]);
/** Far above any real post image; refuses decompression bombs that fit in a 5 MB run file. */
export const MAX_INPUT_PIXELS = 50_000_000;
const SHARP_INPUT = { limitInputPixels: MAX_INPUT_PIXELS };
const AGENTS_FOLDER = "AI agents";
const MAX_SIDE = 2048;
const AGENT_DELIVERABLE: OutboundOpts = { reason: "agent-deliverable" };

/**
 * The saved file's name: `<actionId>-<run file name>.jpg`. Unique per action, so one action can never
 * replace the image of another action's pending post; the same action retried replaces its own file.
 */
export function postImageName(actionId: string, name: string): string {
  const base = name.replace(/\.[^.]*$/, "");
  return `${actionId}-${base || "image"}.jpg`;
}

/** The image's real format, refused unless png, jpeg or webp; a pixel bomb is too large. */
async function checkImageBytes(data: Buffer): Promise<void> {
  let format: string | undefined;
  try {
    format = (await sharp(data, SHARP_INPUT).metadata()).format;
  } catch (err) {
    if (err instanceof Error && /pixel limit/i.test(err.message)) throw new PostImageError(POST_IMAGE_TOO_LARGE_MESSAGE);
    throw err;
  }
  if (!format || !ACCEPTED_FORMATS.has(format)) throw new PostImageError(POST_IMAGE_TYPES_MESSAGE);
}

/**
 * Saves one image for a post and returns its Drive id and a direct-content URL. `actionId` (the
 * approved action's id) is required and goes into the file name (`postImageName`): saving again for
 * the same action replaces that file's content (same id), so a retried approval leaves no copies,
 * and two actions never share a file.
 */
export async function savePostImage(
  clientAccountId: string,
  image: { name: string; mimeType: string; data: Buffer },
  folder: PostImageFolder,
  actionId: string,
): Promise<{ driveFileId: string; publicUrl: string }> {
  if (!actionId) throw new Error("savePostImage needs the action id");
  if (!ACCEPTED_TYPES.has(image.mimeType.toLowerCase())) throw new PostImageError(POST_IMAGE_TYPES_MESSAGE);
  const root = await clientDriveRoot(clientAccountId);
  if (!root) throw new PostImageError(NO_DRIVE_FOLDER_MESSAGE);
  await checkImageBytes(image.data);

  const jpeg = await sharp(image.data, SHARP_INPUT)
    .rotate()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();

  const owner = { clientAccountId };
  const agents = await ensureFolder(root, AGENTS_FOLDER, owner, false, AGENT_DELIVERABLE);
  const dest = await ensureFolder(agents, folder, owner, false, AGENT_DELIVERABLE);
  const { id } = await uploadReplace(dest, postImageName(actionId, image.name), "image/jpeg", jpeg, owner, AGENT_DELIVERABLE);
  try {
    await shareAnyoneReader(id, owner, AGENT_DELIVERABLE);
  } catch (err) {
    // Best effort: a file in an already-shared folder can still be fetched.
    console.warn(`[post-images] sharing ${id} failed:`, err instanceof Error ? err.message : String(err));
  }
  return { driveFileId: id, publicUrl: driveDirectUrl(id) };
}
