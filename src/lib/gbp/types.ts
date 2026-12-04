// Google Business Profile domain types (the subset the Reviews Tools page uses).

export type GbpLocation = {
  /** Resource name: accounts/{accountId}/locations/{locationId}. */
  name: string;
  title: string;
  address: string | null;
  /** From location metadata (readMask "metadata"): for the Maps embed on LOCAL blog posts. */
  placeId?: string | null;
  mapsUri?: string | null;
  /** The listing's website (readMask "websiteUri"). */
  websiteUri?: string | null;
};

export type GbpReply = {
  comment: string;
  updateTime: string;
};

export type GbpReview = {
  reviewId: string;
  /** The parent location resource name (accounts/{a}/locations/{l}). */
  name: string;
  reviewer: string;
  /** 1–5, or 0 when unspecified. */
  starRating: number;
  comment: string;
  createTime: string;
  reply: GbpReply | null;
};
