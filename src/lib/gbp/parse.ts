import type { GbpLocation, GbpReview } from "./types";

const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

export function starToNumber(s: string): number {
  return STARS[s] ?? 0;
}

type RawLocation = {
  name?: string;
  title?: string;
  storefrontAddress?: {
    addressLines?: string[];
    locality?: string;
    administrativeArea?: string;
  };
  metadata?: { placeId?: string; mapsUri?: string };
  websiteUri?: string;
};

export function parseLocation(raw: RawLocation): GbpLocation {
  const a = raw?.storefrontAddress;
  const address = a
    ? [...(a.addressLines ?? []), a.locality, a.administrativeArea].filter(Boolean).join(", ")
    : "";
  return {
    name: String(raw?.name ?? ""),
    title: String(raw?.title ?? "(untitled)"),
    address: address || null,
    placeId: raw?.metadata?.placeId || null,
    mapsUri: raw?.metadata?.mapsUri || null,
    websiteUri: raw?.websiteUri || null,
  };
}

type RawReview = {
  reviewId?: string;
  reviewer?: { displayName?: string };
  starRating?: string;
  comment?: string;
  createTime?: string;
  reviewReply?: { comment?: string; updateTime?: string };
};

export function parseReview(raw: RawReview, locationName: string): GbpReview {
  const reply = raw?.reviewReply
    ? { comment: String(raw.reviewReply.comment ?? ""), updateTime: String(raw.reviewReply.updateTime ?? "") }
    : null;
  return {
    reviewId: String(raw?.reviewId ?? ""),
    name: locationName,
    reviewer: String(raw?.reviewer?.displayName ?? "Anonymous"),
    starRating: starToNumber(String(raw?.starRating ?? "")),
    comment: String(raw?.comment ?? ""),
    createTime: String(raw?.createTime ?? ""),
    reply,
  };
}
