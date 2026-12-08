import { clientBrainSchema, type ClientBrain } from "@/lib/clients/brain";

/**
 * The Brain as the Setup card needs it: the stored JSON read through the schema, without the
 * credentials or the old imported notes (the card only counts what is filled in). A missing or
 * invalid Brain is null, which the card reads as empty.
 */
export function brainForCard(raw: unknown): ClientBrain | null {
  const parsed = clientBrainSchema.safeParse(raw);
  if (!parsed.success) return null;
  const brain: ClientBrain = { ...parsed.data };
  delete brain.credentials;
  delete brain.legacy;
  return brain;
}
