// Placements: every place one blog post went (or will go) and its state, for the
// Tracker icons (team) and the project Content tab (clients). Pure: built from
// rows the tracker loader already selects. Spec:
// docs/superpowers/specs/2026-11-04-content-placements-design.md
import type { BlogPostStatus, SocialChannel, SocialPostStatus } from "@prisma/client";

export type PlacementState = "NEEDS_APPROVAL" | "GOING_OUT" | "LIVE" | "FAILED" | "REJECTED" | "MANUAL" | "NOT_MADE";
export type Destination = "WEBSITE" | "GOOGLE" | "YOUTUBE" | "FACEBOOK" | "INSTAGRAM" | "LINKEDIN" | "X" | "PINTEREST" | "WORDPRESS_COM" | "BLOGGER" | "TUMBLR";

export type PartRef =
  | { type: "wordpress" }
  | { type: "social"; channel: SocialChannel }
  | { type: "youtube" }
  | { type: "reel"; channel: "FACEBOOK" | "INSTAGRAM" }
  | { type: "video" }; // NOT_MADE only

export type PlacementPart = {
  kind: "page" | "post" | "reel" | "short" | "video";
  ref: PartRef;
  state: PlacementState;
  url: string | null;
  error: string | null;
  liveAt: Date | null;
  /** A manual channel a person marked posted (can be undone). */
  marked: boolean;
  /** Video parts only: WordPress is set up and the post isn't on it yet, so YouTube / Reels refuse to share. */
  waitingForWebsite?: boolean;
};

export type Placement = { destination: Destination; state: PlacementState; parts: PlacementPart[] };

export type PlacementInput = {
  status: BlogPostStatus;
  wpPostId: number | null;
  wpUrl: string | null;
  publishedAt: Date | null;
  error: string | null;
  wordpressConfigured: boolean;
  socialPosts: {
    channel: SocialChannel;
    status: SocialPostStatus;
    url: string | null;
    error: string | null;
    publishedAt: Date | null;
    markedPostedById: string | null;
  }[];
  video: null | {
    status: string; // RENDERING | READY | FAILED
    youtubeStatus: string | null;
    youtubeUrl: string | null;
    youtubeError: string | null;
    youtubeUploadedAt: Date | null;
    shares: { channel: string; status: string; url: string | null; error: string | null; sharedAt: Date | null }[];
  };
  connections: { youtube: boolean; facebook: boolean; instagram: boolean };
};

/** The one order destinations are listed in, everywhere (icons, slots, CSV). */
export const DESTINATION_ORDER: Destination[] = ["WEBSITE", "GOOGLE", "YOUTUBE", "FACEBOOK", "INSTAGRAM", "LINKEDIN", "X", "PINTEREST", "WORDPRESS_COM", "BLOGGER", "TUMBLR"];
const ORDER = DESTINATION_ORDER;
const SEVERITY: PlacementState[] = ["FAILED", "REJECTED", "NEEDS_APPROVAL", "GOING_OUT", "MANUAL", "NOT_MADE", "LIVE"];

/** The state an icon shows when it holds several parts (e.g. a Facebook post and a Reel). */
export function worstState(states: PlacementState[]): PlacementState {
  return SEVERITY.find((s) => states.includes(s)) ?? "LIVE";
}

const part = (kind: PlacementPart["kind"], ref: PartRef, state: PlacementState, over: Partial<PlacementPart> = {}): PlacementPart => ({
  kind,
  ref,
  state,
  url: null,
  error: null,
  liveAt: null,
  marked: false,
  ...over,
});

const destinationOf = (ch: SocialChannel): Destination => (ch === "GBP" ? "GOOGLE" : ch);

export function buildPlacements(p: PlacementInput): Placement[] {
  const parts = new Map<Destination, PlacementPart[]>();
  const add = (d: Destination, x: PlacementPart) => parts.set(d, [...(parts.get(d) ?? []), x]);
  const rejected = p.status === "REJECTED";
  const inFlight = p.status === "PUBLISHING" || p.status === "APPROVED";

  // Website (WordPress)
  if (p.wordpressConfigured || p.wpUrl) {
    let state: PlacementState;
    if (p.wpUrl) state = "LIVE";
    else if (rejected) state = "REJECTED";
    else if (p.status === "PUBLISHING") state = "GOING_OUT";
    // BlogPost.error is only set by a WordPress failure (publish.ts); the post status
    // can be FAILED from a social channel alone, or PARTIAL with WordPress failed.
    else if (!p.wpPostId && p.error) state = "FAILED";
    else if (p.status === "APPROVED") state = "GOING_OUT";
    else state = "NEEDS_APPROVAL";
    add(
      "WEBSITE",
      part("page", { type: "wordpress" }, state, {
        url: p.wpUrl,
        liveAt: p.wpUrl ? p.publishedAt : null,
        error: state === "FAILED" ? p.error : null,
      })
    );
  }

  // Social posts (GBP, Facebook, Instagram, manual channels)
  for (const s of p.socialPosts) {
    if (s.status === "SKIPPED") continue;
    let state: PlacementState;
    if (s.status === "PUBLISHED") state = "LIVE";
    else if (rejected) state = "REJECTED";
    else if (s.status === "FAILED") state = "FAILED";
    else if (s.status === "MANUAL") state = "MANUAL";
    else state = inFlight ? "GOING_OUT" : "NEEDS_APPROVAL";
    add(
      destinationOf(s.channel),
      part("post", { type: "social", channel: s.channel }, state, {
        url: state === "LIVE" ? s.url : null,
        liveAt: state === "LIVE" ? s.publishedAt : null,
        error: state === "FAILED" ? s.error : null,
        marked: !!s.markedPostedById,
      })
    );
  }

  // Video: YouTube Short + Facebook / Instagram Reels
  const v = p.video;
  // Same gate as uploadGate / shareGate: wait for WordPress when it's set up.
  const waitingForWebsite = p.wordpressConfigured && !p.wpUrl;
  if (v?.status === "READY") {
    if (p.connections.youtube || v.youtubeStatus) {
      const yt = v.youtubeStatus;
      const state: PlacementState =
        yt === "UPLOADED" ? "LIVE" : rejected ? "REJECTED" : yt === "UPLOADING" ? "GOING_OUT" : yt === "FAILED" ? "FAILED" : "NEEDS_APPROVAL";
      add(
        "YOUTUBE",
        part("short", { type: "youtube" }, state, {
          url: state === "LIVE" ? v.youtubeUrl : null,
          liveAt: state === "LIVE" ? v.youtubeUploadedAt : null,
          error: state === "FAILED" ? v.youtubeError : null,
          waitingForWebsite: state === "NEEDS_APPROVAL" && waitingForWebsite,
        })
      );
    }
    for (const ch of ["FACEBOOK", "INSTAGRAM"] as const) {
      const share = v.shares.find((x) => x.channel === ch);
      const connected = ch === "FACEBOOK" ? p.connections.facebook : p.connections.instagram;
      if (!share && !connected) continue;
      const st = share?.status;
      const state: PlacementState =
        st === "SHARED"
          ? "LIVE"
          : rejected
            ? "REJECTED"
            : st === "SHARING" || st === "PROCESSING"
              ? "GOING_OUT"
              : st === "FAILED"
                ? "FAILED"
                : "NEEDS_APPROVAL";
      add(
        ch,
        part("reel", { type: "reel", channel: ch }, state, {
          url: state === "LIVE" ? (share?.url ?? null) : null,
          liveAt: state === "LIVE" ? (share?.sharedAt ?? null) : null,
          error: state === "FAILED" ? (share?.error ?? null) : null,
          waitingForWebsite: state === "NEEDS_APPROVAL" && waitingForWebsite,
        })
      );
    }
  } else if (!p.wpPostId && !rejected) {
    // No finished video yet: Make Q&A video only works before the post is on WordPress.
    add("YOUTUBE", part("video", { type: "video" }, "NOT_MADE"));
  }

  return ORDER.flatMap((d) => {
    const ps = parts.get(d);
    if (!ps?.length) return [];
    // Post before Reel within one icon.
    const sorted = [...ps].sort((a, b) => (a.kind === "reel" ? 1 : 0) - (b.kind === "reel" ? 1 : 0));
    return [{ destination: d, state: worstState(sorted.map((x) => x.state)), parts: sorted }];
  });
}

export type ClientPlacementState = "NEEDS_APPROVAL" | "GOING_OUT" | "LIVE";
export type ClientPlacement = {
  destination: Destination;
  state: ClientPlacementState;
  parts: { kind: PlacementPart["kind"]; state: ClientPlacementState; url: string | null; liveAt: Date | null }[];
};

const CLIENT_SEVERITY: ClientPlacementState[] = ["NEEDS_APPROVAL", "GOING_OUT", "LIVE"];

/**
 * What a CLIENT user sees: no failures, rejections, manual channels or unmade
 * videos, no error text. A failure reads as "going out" until the team fixes it;
 * "needs approval" shows only while the post is shared with them.
 */
export function clientPlacements(placements: Placement[], ctx: { inClientReview: boolean }): ClientPlacement[] {
  return placements.flatMap((pl) => {
    const parts = pl.parts.flatMap((x): ClientPlacement["parts"] => {
      let state: ClientPlacementState | null;
      if (x.state === "LIVE") state = "LIVE";
      else if (x.state === "GOING_OUT" || x.state === "FAILED") state = "GOING_OUT";
      else if (x.state === "NEEDS_APPROVAL") state = ctx.inClientReview ? "NEEDS_APPROVAL" : null;
      else state = null;
      return state ? [{ kind: x.kind, state, url: state === "LIVE" ? x.url : null, liveAt: state === "LIVE" ? x.liveAt : null }] : [];
    });
    if (!parts.length) return [];
    const state = CLIENT_SEVERITY.find((s) => parts.some((x) => x.state === s)) ?? "LIVE";
    return [{ destination: pl.destination, state, parts }];
  });
}

const manilaMonth = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit" }).format(d);

/** Live placements this calendar month (Manila time) and all time, for the client's tiles. */
export function countLive(placementsPerPost: ClientPlacement[][], now: Date): { thisMonth: number; thisMonthPosts: number; allTime: number } {
  const month = manilaMonth(now);
  let thisMonth = 0;
  let thisMonthPosts = 0;
  let allTime = 0;
  for (const post of placementsPerPost) {
    let inMonth = 0;
    for (const pl of post)
      for (const x of pl.parts) {
        if (x.state !== "LIVE") continue;
        allTime++;
        if (x.liveAt && manilaMonth(new Date(x.liveAt)) === month) inMonth++;
      }
    thisMonth += inMonth;
    if (inMonth) thisMonthPosts++;
  }
  return { thisMonth, thisMonthPosts, allTime };
}
