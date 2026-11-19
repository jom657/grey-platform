// Client-safe: where a post's video can go (Post video dialog) and which
// remembered channels to post now, keep for later or drop. Pure, no I/O.

export type VideoChannel = "YOUTUBE" | "FACEBOOK" | "INSTAGRAM";
export const VIDEO_CHANNELS: VideoChannel[] = ["YOUTUBE", "FACEBOOK", "INSTAGRAM"];
export const VIDEO_CHANNEL_LABEL: Record<VideoChannel, string> = {
  YOUTUBE: "YouTube",
  FACEBOOK: "Facebook Reel",
  INSTAGRAM: "Instagram Reel",
};

export const isVideoChannel = (c: unknown): c is VideoChannel => VIDEO_CHANNELS.includes(c as VideoChannel);

/**
 * Why a channel can't take the video right now (the YouTube upload gate and the
 * Reel share gate share these names), or null when it can.
 */
export type ChannelBlock =
  | "NO_VIDEO"
  | "NOT_CONNECTED"
  | "PICK_PAGE"
  | "BROKEN"
  | "NO_INSTAGRAM"
  | "NOT_SET_UP"
  | "WAIT_WORDPRESS"
  | "DONE"
  | "GOING";

/** What the dialog shows for a channel. Only `ready` and `after_post` can be ticked. */
export type ChannelState = "ready" | "after_post" | "posted" | "posting" | "connect" | "fix";

export function channelState(block: ChannelBlock | null): ChannelState {
  switch (block) {
    case null:
    case "NO_VIDEO":
      return "ready";
    case "WAIT_WORDPRESS":
      return "after_post";
    case "DONE":
      return "posted";
    case "GOING":
      return "posting";
    case "NOT_CONNECTED":
    case "PICK_PAGE":
      return "connect";
    default:
      return "fix";
  }
}

export const canTick = (s: ChannelState) => s === "ready" || s === "after_post";

const SHORT_NAME: Record<VideoChannel, string> = { YOUTUBE: "YouTube", FACEBOOK: "Facebook", INSTAGRAM: "Instagram" };
const list = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export type DialogVersion = { id: string; number: number; kind: "DRAFT" | "FINAL" };

/** What the Post video dialog's button says and sends, and the line above it. */
export function dialogPlan(d: {
  versions: DialogVersion[]; // newest first
  usedVersionId: string | null;
  hasVideo: boolean;
  makingFinal: boolean;
  onWordPress: boolean;
  selectedId: string | null;
  ticked: VideoChannel[];
  channels: { channel: VideoChannel; state: ChannelState }[];
}): { label: string; note: string | null; canSubmit: boolean; versionId: string | null } {
  const ticked = d.ticked.filter((c) => canTick(d.channels.find((x) => x.channel === c)?.state ?? "fix"));
  const where = list(ticked.map((c) => SHORT_NAME[c]));
  const afterPost = ticked.some((c) => d.channels.find((x) => x.channel === c)?.state === "after_post");
  const sel = d.versions.find((v) => v.id === d.selectedId) ?? null;
  const isUsed = sel ? sel.id === d.usedVersionId : d.hasVideo;

  if (d.makingFinal)
    return {
      label: "Save",
      note: ticked.length ? `Making the final version. It posts to ${where} when it's done.` : "Making the final version. Tick where it should post when it's done.",
      canSubmit: true,
      versionId: null,
    };
  if (!sel && !d.hasVideo) return { label: "Post", note: "No version yet.", canSubmit: false, versionId: null };
  if (sel && !isUsed && d.onWordPress)
    return {
      label: `Use version ${sel.number}`,
      note: "This post is live already, so a new version can't go into it. Use Tools → Video editor.",
      canSubmit: false,
      versionId: null,
    };
  if (sel && !isUsed && sel.kind === "DRAFT" && sel.id !== d.versions[0]?.id)
    return {
      label: `Use version ${sel.number}`,
      note: "Only the latest draft can be made final. Ask for changes in the video editor.",
      canSubmit: false,
      versionId: null,
    };
  if (sel && !isUsed) {
    const n = sel.number;
    const note =
      sel.kind === "DRAFT"
        ? `Version ${n} is a draft. The final version is made first (about 10 minutes)${ticked.length ? `, then it posts to ${where} on its own.` : "."}`
        : !ticked.length
          ? `Version ${n} becomes the post's video.`
          : afterPost
            ? `Version ${n} becomes the post's video. It posts to ${where} once the post is live.`
            : `Version ${n} becomes the post's video and posts to ${where} now.`;
    return { label: ticked.length ? `Use version ${n} and post` : `Use version ${n}`, note, canSubmit: true, versionId: sel.id };
  }
  if (!ticked.length) return { label: "Post", note: "Tick where to post it.", canSubmit: false, versionId: null };
  return {
    label: `Post to ${where}`,
    note: afterPost ? "It posts once the post is live on the website." : null,
    canSubmit: true,
    versionId: sel?.id ?? null,
  };
}

/**
 * Remembered channels against what each can do now: post the open ones, keep
 * the ones waiting on the final render or the live post, drop the rest (not
 * connected, broken, already posted or posting).
 */
export function planRemembered(
  remembered: string[],
  blockOf: (c: VideoChannel) => ChannelBlock | null
): { post: VideoChannel[]; keep: VideoChannel[] } {
  const post: VideoChannel[] = [];
  const keep: VideoChannel[] = [];
  for (const c of new Set(remembered)) {
    if (!isVideoChannel(c)) continue;
    const b = blockOf(c);
    if (b === null) post.push(c);
    else if (b === "NO_VIDEO" || b === "WAIT_WORDPRESS") keep.push(c);
  }
  return { post, keep };
}
