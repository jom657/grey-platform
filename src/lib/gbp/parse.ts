import type { GbpLocalPost, GbpLocation, GbpLocationProfile, GbpPrice, GbpReview, GbpService } from "./types";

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
    regionCode?: string;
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
  categories?: {
    primaryCategory?: { name?: string; displayName?: string };
    additionalCategories?: { name?: string; displayName?: string }[];
  };
  languageCode?: string;
  serviceItems?: {
    structuredServiceItem?: { serviceTypeId?: string; description?: string };
    freeFormServiceItem?: { category?: string; label?: { displayName?: string; description?: string } };
    price?: { currencyCode?: string; units?: string; nanos?: number };
  }[];
  phoneNumbers?: { primaryPhone?: string };
  websiteUri?: string;
  storefrontAddress?: RawLocation["storefrontAddress"];
  serviceArea?: { places?: { placeInfos?: { placeName?: string }[] } };
  regularHours?: { periods?: { openDay?: string; openTime?: RawTime; closeDay?: string; closeTime?: RawTime }[] };
  specialHours?: {
    specialHourPeriods?: { startDate?: RawDate; endDate?: RawDate; openTime?: RawTime; closeTime?: RawTime; closed?: boolean }[];
  };
  profile?: { description?: string };
  openInfo?: { status?: string };
  metadata?: { mapsUri?: string; canModifyServiceList?: boolean; hasPendingEdits?: boolean };
};

function dateText(d: RawDate): string {
  return d ? `${d.year ?? 0}-${pad(d.month)}-${pad(d.day)}` : "";
}

function parseServices(items: RawProfile["serviceItems"]): GbpService[] {
  const out: GbpService[] = [];
  for (const it of items ?? []) {
    const p = it.price;
    const price: GbpPrice | null = p?.currencyCode
      ? { currencyCode: p.currencyCode, units: String(p.units ?? "0"), nanos: p.nanos ?? 0 }
      : null;
    const s = it.structuredServiceItem;
    const f = it.freeFormServiceItem;
    if (s?.serviceTypeId) {
      out.push({ kind: "structured", serviceTypeId: s.serviceTypeId, name: null, description: s.description || null, price });
    } else if (f?.label?.displayName) {
      out.push({
        kind: "freeform",
        categoryId: f.category ?? "",
        name: f.label.displayName,
        description: f.label.description || null,
        price,
      });
    }
  }
  return out;
}

/** A Business Information location (the full readMask) as a flat profile. */
export function parseLocationProfile(raw: RawProfile): GbpLocationProfile {
  const a = raw?.storefrontAddress;
  const address = a ? [...(a.addressLines ?? []), a.locality, a.administrativeArea].filter(Boolean).join(", ") : "";
  return {
    title: String(raw?.title ?? "(untitled)"),
    primaryCategory: raw?.categories?.primaryCategory?.displayName || null,
    additionalCategories: (raw?.categories?.additionalCategories ?? []).map((c) => c.displayName ?? "").filter(Boolean),
    primaryCategoryId: raw?.categories?.primaryCategory?.name || null,
    additionalCategoryIds: (raw?.categories?.additionalCategories ?? []).map((c) => c.name ?? "").filter(Boolean),
    regionCode: a?.regionCode || null,
    languageCode: raw?.languageCode || null,
    services: parseServices(raw?.serviceItems),
    canModifyServiceList: typeof raw?.metadata?.canModifyServiceList === "boolean" ? raw.metadata.canModifyServiceList : null,
    hasPendingEdits: raw?.metadata?.hasPendingEdits === true,
    phone: raw?.phoneNumbers?.primaryPhone || null,
    website: raw?.websiteUri || null,
    address: address || null,
    serviceArea: (raw?.serviceArea?.places?.placeInfos ?? []).map((p) => p.placeName ?? "").filter(Boolean),
    regularHours: (raw?.regularHours?.periods ?? []).map((p) => {
      const day = String(p.openDay ?? "");
      return {
        day,
        open: timeText(p.openTime),
        close: timeText(p.closeTime),
        ...(p.closeDay && p.closeDay !== day ? { closeDay: p.closeDay } : {}),
      };
    }),
    specialHours: (raw?.specialHours?.specialHourPeriods ?? []).map((p) => {
      const date = dateText(p.startDate);
      const end = p.endDate ? { endDate: dateText(p.endDate) } : {};
      if (p.closed) return { date, ...end, closed: true };
      return { date, ...end, closed: false, open: timeText(p.openTime), close: timeText(p.closeTime) };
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
