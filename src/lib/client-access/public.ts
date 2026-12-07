// What the client's access page (/access/<token>) may see of the access rows. The row's
// `detail` and the target's `agencyReason` (and login ids) are for the agency only and never
// leave this mapper; agency-side states read as neutral words (spec "The client's page").
// Server only (steps/targets read the database module); client components import its types only.
import { accessSteps } from "./steps";
import { formatManagerId } from "./targets";
import type { AccessItemView } from "./items";
import type { AccessItemKey } from "./types";

/** PROBLEM → CHECKING; INVITE_PENDING and NEEDS_PICK → RECEIVED; OFF rows are left out. */
export type PublicAccessState = "WAITING" | "DONE" | "CHECKING" | "RECEIVED" | "SKIPPED";

export type PublicAccessItem = {
  item: AccessItemKey;
  state: PublicAccessState;
  title: string;
  steps: string[];
  helpUrl: string | null;
  copyValue: string | null;
  /** Ads only: "manager" needs the customer id, "email" takes it optionally; null when not ready. */
  adsMode: "manager" | "email" | null;
  wordpressDone: boolean;
  /** False while the agency is still setting the row up (no address to show yet). */
  ready: boolean;
  /** The client's own Ads customer id, formatted, once typed. */
  adsCustomerId: string | null;
  /** A short neutral status line for the client, or null. */
  note: string | null;
};

export type PublicAccessPage = {
  ok: true;
  agency: { name: string; logoUrl: string | null; accent: string | null };
  businessName: string;
  items: PublicAccessItem[];
};

export const NOTE_CHECKING = "We're checking this";
export const NOTE_RECEIVED = "Received, your agency will confirm it";
const NOTE_ADS_NOT_SENT = "We'll send the request shortly; check back later.";
const NOTE_ADS_SENT = "Request sent. In Google Ads, open Admin → Access and security → Managers and accept it.";

function publicState(state: AccessItemView["state"]): PublicAccessState | null {
  switch (state) {
    case "OFF":
      return null;
    case "PROBLEM":
      return "CHECKING";
    case "INVITE_PENDING":
    case "NEEDS_PICK":
      return "RECEIVED";
    default:
      return state;
  }
}

/** Ads manager mode, WAITING with an id: the agency detail picks a neutral line (never sent itself). */
function adsManagerNote(v: AccessItemView): string | null {
  if (!v.adsCustomerId || !v.detail) return null;
  if (v.detail === "Link request not sent yet") return NOTE_ADS_NOT_SENT;
  if (v.detail.startsWith("Link request sent") || v.detail.startsWith("The client declined")) return NOTE_ADS_SENT;
  return null;
}

export function toPublicItems(views: AccessItemView[]): PublicAccessItem[] {
  return views.flatMap((v): PublicAccessItem[] => {
    const state = publicState(v.state);
    if (!state) return [];
    const { title, steps, helpUrl, copyValue } = accessSteps(v.target);
    const ready = v.target.kind !== "waiting";
    const adsMode = v.item === "ADS" && (v.target.kind === "manager" || v.target.kind === "email") ? v.target.kind : null;
    let note: string | null = null;
    if (state === "CHECKING") note = NOTE_CHECKING;
    else if (state === "RECEIVED") note = NOTE_RECEIVED;
    else if (state === "WAITING" && adsMode === "manager") note = adsManagerNote(v);
    return [{
      item: v.item,
      state,
      title,
      steps,
      helpUrl,
      copyValue,
      adsMode,
      wordpressDone: v.item === "WORDPRESS" && v.state === "DONE",
      ready,
      adsCustomerId: v.item === "ADS" && v.adsCustomerId ? formatManagerId(v.adsCustomerId) : null,
      note,
    }];
  });
}

