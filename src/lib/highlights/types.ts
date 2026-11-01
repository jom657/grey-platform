/** Shared, DB-free types for Monthly Highlights (safe to import in client code). */

/** `prior` is null when the month before isn't fully covered by the data. */
export type Pair = { current: number; prior: number | null };

export type MonthFacts = {
  month: string; // "YYYY-MM"
  businessName: string;
  website: {
    organicSessions: Pair;
    allSessions: Pair;
    users: Pair;
    newUsers: Pair;
    returningUsers: Pair;
    /** Organic ÷ all sessions this month, in percent (one decimal); null when no sessions. */
    organicShare: number | null;
  } | null;
  search: {
    clicks: Pair;
    impressions: Pair;
    /** Click rate in percent (e.g. 0.3 = 0.3%). */
    ctr: { current: number | null; prior: number | null };
    position: { current: number | null; prior: number | null };
  } | null;
  keywords: {
    improved: number;
    declined: number;
    started: number;
    stopped: number;
    positionsGained: number;
    positionsLost: number;
    /** Today's rank-tracker snapshot; null when there is none. */
    localPackToday: { inPack: number; tracked: number } | null;
  } | null;
  gbp: {
    calls: Pair;
    directions: Pair;
    websiteClicks: Pair;
    views: Pair;
    /** Last reported day when GBP hasn't covered the whole month yet. */
    dataThrough: string | null;
  } | null;
};

export type Block = "website" | "search" | "keywords" | "gbp";
export const BLOCKS: Block[] = ["website", "search", "keywords", "gbp"];
export const BLOCK_LABEL: Record<Block, string> = {
  website: "Website",
  search: "Google search",
  keywords: "Keywords",
  gbp: "Business Profile",
};

export type Paragraphs = Record<Block, string | null>;
