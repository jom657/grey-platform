import type { LsaAutomationConfig } from "@prisma/client";
import type { DrafterConfig } from "./reply-drafter";
import { parseFollowups } from "./followups";

export type { FollowupStep } from "./followups";

export function parseBusinessHours(raw: unknown): { start: number; end: number } | null {
  if (raw && typeof raw === "object") {
    const r = raw as { start?: unknown; end?: unknown };
    if (typeof r.start === "number" && typeof r.end === "number") {
      return { start: r.start, end: r.end };
    }
  }
  return null;
}

export function configToDrafterConfig(cfg: LsaAutomationConfig): DrafterConfig {
  return {
    initialTemplate: cfg.initialTemplate,
    afterHoursTemplate: cfg.afterHoursTemplate,
    noPhoneTemplate: cfg.noPhoneTemplate,
    businessHours: parseBusinessHours(cfg.businessHours),
    timezone: cfg.timezone,
    businessInfo: cfg.businessInfo,
    replyInstructions: cfg.replyInstructions,
  };
}

export { parseFollowups };
