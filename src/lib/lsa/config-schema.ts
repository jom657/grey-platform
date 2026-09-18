import { z } from "zod";

/**
 * Zod schema for the per-client WhatsApp lead-alert settings stored on
 * LsaAutomationConfig.notifyWhatsapp. Lives in a plain module (not the
 * "use server" action file, which may only export async functions) so it can
 * be reused by the action and unit-tested directly.
 */
export const notifyWhatsappSchema = z.object({
  enabled: z.boolean(),
  onNewLead: z.boolean(),
  onConsumerReply: z.boolean(),
  onAutoReply: z.boolean(),
  onSequenceComplete: z.boolean(),
});

export type NotifyWhatsappInput = z.infer<typeof notifyWhatsappSchema>;
