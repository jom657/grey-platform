import type { ClientGoogleService } from "@/lib/agencies/constants";

/** "1234567890" → "123-456-7890" (an Ads customer or manager id). Pure, safe for client code. */
export function formatManagerId(id: string): string {
  const d = id.replace(/\D/g, "");
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : d;
}

export type AccessItemKey = "GBP" | "GSC" | "GA" | "ADS" | "WORDPRESS";
export const ACCESS_ITEMS: AccessItemKey[] = ["GBP", "GSC", "GA", "ADS", "WORDPRESS"];

export type AccessState = "WAITING" | "DONE" | "NEEDS_PICK" | "INVITE_PENDING" | "PROBLEM" | "SKIPPED" | "OFF";

export const ITEM_SERVICE: Record<Exclude<AccessItemKey, "WORDPRESS">, ClientGoogleService> = {
  GBP: "GOOGLE_GBP",
  GSC: "GOOGLE_GSC",
  GA: "GOOGLE_GA",
  ADS: "GOOGLE_ADS",
};

export type AccessTarget =
  | { item: "GBP" | "GSC" | "GA"; kind: "email"; email: string; agencyLoginId: string }
  | { item: "ADS"; kind: "email"; email: string; agencyLoginId: string }
  | { item: "ADS"; kind: "manager"; managerCustomerId: string }
  | { item: "WORDPRESS"; kind: "email"; email: string }
  | { item: AccessItemKey; kind: "waiting"; agencyReason: string };
