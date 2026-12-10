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

export type GbpPrice = { currencyCode: string; units: string; nanos: number };

/** One service on a profile: picked from the category's list (structured) or typed by the owner (freeform). */
export type GbpService =
  | { kind: "structured"; serviceTypeId: string; name: string | null; description: string | null; price: GbpPrice | null }
  | { kind: "freeform"; categoryId: string; name: string; description: string | null; price: GbpPrice | null };

/** A service type a category allows. */
export type GbpServiceType = { categoryId: string; serviceTypeId: string; name: string };

/** A category as Google describes it (FULL view). */
export type GbpCategoryInfo = { id: string; name: string; serviceTypes: { serviceTypeId: string; name: string }[] };

/** A location's live profile (Business Information API), flattened for reading. */
export type GbpLocationProfile = {
  title: string;
  primaryCategory: string | null;
  additionalCategories: string[];
  /** Google's full `categories/gcid:...` names, in the same order as the display names above. */
  primaryCategoryId: string | null;
  additionalCategoryIds: string[];
  regionCode: string | null;
  languageCode: string | null;
  services: GbpService[];
  canModifyServiceList: boolean | null;
  hasPendingEdits: boolean;
  phone: string | null;
  website: string | null;
  address: string | null;
  serviceArea: string[];
  /** `closeDay` is set only when it differs from `day` (an overnight shift). Split shifts are separate entries. */
  regularHours: { day: string; open: string; close: string; closeDay?: string }[];
  specialHours: { date: string; endDate?: string; closed: boolean; open?: string; close?: string }[];
  description: string | null;
  openStatus: string | null;
  mapsUri: string | null;
};

export type GbpLocalPost = {
  name: string;
  summary: string | null;
  topicType: string | null;
  state: string | null;
  createTime: string | null;
  searchUrl: string | null;
  callToAction: { actionType: string; url: string | null } | null;
};
