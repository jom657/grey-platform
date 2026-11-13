// CallRail's call object, reduced to what lead forwarding uses.

export type CallrailCall = {
  id: string;
  companyId: string;
  direction: string;
  answered: boolean | null;
  voicemail: boolean;
  customerName: string | null;
  customerPhone: string | null;
  source: string | null;
  startTime: string;
  recordingPlayer: string | null;
};

const text = (v: unknown): string | null => {
  if (typeof v === "number") return String(v);
  if (typeof v !== "string") return null;
  return v.trim() || null;
};

export function parseCall(raw: unknown): CallrailCall {
  const r = (raw ?? {}) as Record<string, unknown>;
  const id = text(r.id);
  const companyId = text(r.company_id);
  const startTime = text(r.start_time);
  if (!id || !companyId || !startTime) throw new Error("CallRail call is missing id, company or time");
  return {
    id,
    companyId,
    direction: text(r.direction) ?? "",
    answered: typeof r.answered === "boolean" ? r.answered : null,
    voicemail: r.voicemail === true,
    customerName: text(r.customer_name),
    customerPhone: text(r.customer_phone_number),
    source: text(r.source) ?? text(r.source_name),
    startTime,
    recordingPlayer: text(r.recording_player),
  };
}

/** A webhook only tells us which call changed; the call itself is fetched from CallRail. */
export function callIdFromWebhook(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const r = body as Record<string, unknown>;
  return text(r.resource_id) ?? text(r.id);
}
