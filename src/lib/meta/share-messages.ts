// Client-safe: Reel share channels, gate reasons and their fixed texts.
import { META_BROKEN } from "@/lib/meta/errors";

export type ReelChannel = "FACEBOOK" | "INSTAGRAM";
export const REEL_CHANNELS: ReelChannel[] = ["FACEBOOK", "INSTAGRAM"];

export type ShareGateReason =
  | "NO_VIDEO"
  | "NOT_CONNECTED"
  | "PICK_PAGE"
  | "BROKEN"
  | "NO_INSTAGRAM"
  | "WAIT_WORDPRESS"
  | "SHARED"
  | "SHARING"
  | "PROCESSING";

export const SHARE_GATE_MESSAGE: Record<ShareGateReason, string> = {
  NO_VIDEO: "This post has no finished video yet",
  NOT_CONNECTED: "Connect Facebook & Instagram in Blog settings first",
  PICK_PAGE: "Pick the client's Page in Blog settings first",
  BROKEN: META_BROKEN,
  NO_INSTAGRAM: "Link an Instagram professional account to this Page in Meta Business Suite, then Reconnect Facebook",
  WAIT_WORDPRESS: "Publish the post first so the caption can link to it.",
  SHARED: "Already shared",
  SHARING: "Already sharing or shared",
  PROCESSING: "Instagram is still processing this Reel",
};
