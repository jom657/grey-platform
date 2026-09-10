export type LsaNotifyEvent =
  | "newLead"
  | "consumerReply"
  | "autoReply"
  | "sequenceComplete";

/** Google service id → human label, e.g. "job_type_id_garage_door_repair"
 *  → "Garage door repair". Single source of truth (re-exported by lsa-ui.tsx). */
export function humanizeService(
  serviceId: string | null | undefined
): string | null {
  if (!serviceId) return null;
  const raw = serviceId.includes(":") ? serviceId.split(":").pop()! : serviceId;
  const cleaned = raw
    .replace(/^(service_area_business_|job_type_id_)/, "")
    .replace(/_/g, " ")
    .trim();
  if (!cleaned) return null;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function truncatePreview(
  text: string | null | undefined,
  max = 140
): string {
  const t = (text ?? "").trim().replace(/\s+/g, " ");
  if (t.length <= max) return t;
  return t.slice(0, max) + "…";
}

function serviceLabel(service: string | null): string {
  return service ?? "LSA lead";
}

export function formatNotification(
  event: LsaNotifyEvent,
  args: {
    service: string | null;
    at: Date;
    preview?: string | null;
    followupCount?: number;
  }
): string {
  const svc = serviceLabel(args.service);
  const preview = truncatePreview(args.preview);
  const time = args.at.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  switch (event) {
    case "newLead":
      return `🔔 New LSA lead — ${svc} · ${time}${preview ? `\n"${preview}"` : ""}`;
    case "consumerReply":
      return `💬 ${svc} lead replied:${preview ? `\n"${preview}"` : ""}`;
    case "autoReply":
      return `✅ Auto-replied to ${svc} lead:${preview ? `\n"${preview}"` : ""}`;
    case "sequenceComplete":
      return `⏳ ${svc} lead went cold — no reply after ${
        args.followupCount ?? 0
      } follow-ups.`;
  }
}
