import type { GbpLocalPost, GbpLocation, GbpLocationProfile, GbpReview } from "./types";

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

type RawTime = { hours?: number; minutes?: number } | string | undefined;
type RawDate = { year?: number; month?: number; day?: number } | undefined;

function pad(n: number | undefined): string {
  return String(n ?? 0).padStart(2, "0");
}

function timeText(t: RawTime): string {
  if (!t) return "";
  if (typeof t === "string") return t.slice(0, 5);
  return `${pad(t.hours)}:${pad(t.minutes)}`;
}

type RawProfile = {
  title?: string;
  categories?: { primaryCategory?: { displayName?: string }; additionalCategories?: { displayName?: string }[] };
  phoneNumbers?: { primaryPhone?: string };
  websiteUri?: string;
  storefrontAddress?: RawLocation["storefrontAddress"];
  serviceArea?: { places?: { placeInfos?: { placeName?: string }[] } };
  regularHours?: { periods?: { openDay?: string; openTime?: RawTime; closeTime?: RawTime }[] };
  specialHours?: {
    specialHourPeriods?: { startDate?: RawDate; openTime?: RawTime; closeTime?: RawTime; closed?: boolean }[];
  };
  profile?: { description?: string };
  openInfo?: { status?: string };
  metadata?: { mapsUri?: string };
};

/** A Business Information location (the full readMask) as a flat profile. */
export function parseLocationProfile(raw: RawProfile): GbpLocationProfile {
  const a = raw?.storefrontAddress;
  const address = a ? [...(a.addressLines ?? []), a.locality, a.administrativeArea].filter(Boolean).join(", ") : "";
  return {
    title: String(raw?.title ?? "(untitled)"),
    primaryCategory: raw?.categories?.primaryCategory?.displayName || null,
    additionalCategories: (raw?.categories?.additionalCategories ?? []).map((c) => c.displayName ?? "").filter(Boolean),
    phone: raw?.phoneNumbers?.primaryPhone || null,
    website: raw?.websiteUri || null,
    address: address || null,
    serviceArea: (raw?.serviceArea?.places?.placeInfos ?? []).map((p) => p.placeName ?? "").filter(Boolean),
    regularHours: (raw?.regularHours?.periods ?? []).map((p) => ({
      day: String(p.openDay ?? ""),
      open: timeText(p.openTime),
      close: timeText(p.closeTime),
    })),
    specialHours: (raw?.specialHours?.specialHourPeriods ?? []).map((p) => {
      const d = p.startDate;
      const date = d ? `${d.year ?? 0}-${pad(d.month)}-${pad(d.day)}` : "";
      if (p.closed) return { date, closed: true };
      return { date, closed: false, open: timeText(p.openTime), close: timeText(p.closeTime) };
    }),
    description: raw?.profile?.description || null,
    openStatus: raw?.openInfo?.status || null,
    mapsUri: raw?.metadata?.mapsUri || null,
  };
}

type RawPost = {
  name?: string;
  summary?: string;
  topicType?: string;
  state?: string;
  createTime?: string;
  searchUrl?: string;
  callToAction?: { actionType?: string; url?: string };
};

export function parseLocalPost(raw: RawPost): GbpLocalPost {
  return {
    name: String(raw?.name ?? ""),
    summary: raw?.summary || null,
    topicType: raw?.topicType || null,
    state: raw?.state || null,
    createTime: raw?.createTime || null,
    searchUrl: raw?.searchUrl || null,
    callToAction: raw?.callToAction?.actionType
      ? { actionType: raw.callToAction.actionType, url: raw.callToAction.url || null }
      : null,
  };
}
