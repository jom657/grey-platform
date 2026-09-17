import type { GbpReviewRecord } from "@prisma/client";

export type GbpAlertKind = "new" | "negative" | "autoPosted";

const STARS = (n: number) => "★".repeat(Math.max(0, Math.min(5, n))) + "☆".repeat(Math.max(0, 5 - n));

/** Build the subject + body for a GBP review alert. Negatives get ⚠️ framing. */
export function gbpAlertContent(kind: GbpAlertKind, r: GbpReviewRecord): { subject: string; body: string } {
  const snippet = (r.comment ?? "").trim().slice(0, 240) || "(no written comment)";
  const stars = `${STARS(r.starRating)} (${r.starRating}/5)`;
  if (kind === "negative") {
    return {
      subject: `⚠️ New ${r.starRating}★ review needs a reply`,
      body: `${stars} from ${r.reviewer}\n\n"${snippet}"\n\nReply in MagnetOS → Tools → GBP Reputation Manager.`,
    };
  }
  if (kind === "autoPosted") {
    return {
      subject: `✅ Auto-replied to a ${r.starRating}★ review`,
      body: `${stars} from ${r.reviewer}\n\n"${snippet}"\n\nAn AI reply was posted automatically.`,
    };
  }
  return {
    subject: `New ${r.starRating}★ Google review`,
    body: `${stars} from ${r.reviewer}\n\n"${snippet}"`,
  };
}
