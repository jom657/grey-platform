import Anthropic from "@anthropic-ai/sdk";

export type TemplateVariant = "initial" | "afterHours" | "noPhone";

export type DrafterConfig = {
  initialTemplate: string;
  afterHoursTemplate?: string | null;
  noPhoneTemplate?: string | null;
  businessHours?: { start: number; end: number } | null;
  timezone: string;
  businessInfo?: string | null;
  replyInstructions?: string | null;
};

export function isAfterHours(
  now: Date,
  hours: { start: number; end: number } | null | undefined,
  timezone: string
): boolean {
  if (!hours) return false;
  try {
    const hourStr = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      hour12: false,
      timeZone: timezone,
    }).format(now);
    const hour = Number(hourStr) % 24;
    return hour < hours.start || hour >= hours.end;
  } catch {
    // An unparseable/invalid IANA timezone (e.g. admin typo) must not fail
    // the whole tick for the account. Treat it as "not after hours" so
    // sends still go out rather than the account silently dying.
    return false;
  }
}

export function selectTemplate(
  cfg: DrafterConfig,
  lead: { phone: string | null },
  now: Date
): { template: string; variant: TemplateVariant } {
  if (!lead.phone && cfg.noPhoneTemplate) {
    return { template: cfg.noPhoneTemplate, variant: "noPhone" };
  }
  if (isAfterHours(now, cfg.businessHours ?? null, cfg.timezone) && cfg.afterHoursTemplate) {
    return { template: cfg.afterHoursTemplate, variant: "afterHours" };
  }
  return { template: cfg.initialTemplate, variant: "initial" };
}

export type DraftArgs = {
  template: string;
  businessInfo?: string | null;
  replyInstructions?: string | null;
  leadMessage: string;
  contactName?: string | null;
};

export async function draftLeadReply(args: DraftArgs): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || !args.leadMessage.trim()) return args.template;

  const prompt = [
    "You are drafting a short SMS-style reply to a Google Local Services Ads lead.",
    "Personalize the TEMPLATE minimally using the lead's message. Keep it to 1-2 sentences.",
    "Do NOT invent facts, prices, availability, or promises not in the business info.",
    "Return ONLY the reply text, no quotes or preamble.",
    args.businessInfo ? `\nBUSINESS INFO:\n${args.businessInfo}` : "",
    args.replyInstructions ? `\nSTYLE RULES:\n${args.replyInstructions}` : "",
    args.contactName ? `\nLEAD NAME: ${args.contactName}` : "",
    `\nTEMPLATE:\n${args.template}`,
    `\nLEAD MESSAGE:\n${args.leadMessage}`,
  ].join("\n");

  try {
    const client = new Anthropic({ apiKey });
    const res = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 300,
      messages: [{ role: "user", content: prompt }],
    });
    const text = res.content.find((b) => b.type === "text")?.text?.trim();
    return text && text.length > 0 ? text : args.template;
  } catch {
    return args.template; // never block a send on the drafter
  }
}
