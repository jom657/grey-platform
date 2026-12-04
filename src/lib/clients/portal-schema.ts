import { clientAccountPatchSchema, clientAccountCreateSchema } from "./schema";

// The only ClientAccount fields an agency edits from its portal. Everything else (ids, links,
// billing, agency, notes, AI context) is stripped: zod objects drop unknown keys.
const FIELDS = {
  businessName: true,
  website: true,
  contactName: true,
  contactEmail: true,
  phone: true,
  address: true,
  serviceArea: true,
  status: true,
} as const;

export const portalClientPatchSchema = clientAccountPatchSchema.pick(FIELDS);

/** Create: businessName required; the agency is never in the body (it comes from the session). */
export const portalClientCreateSchema = clientAccountCreateSchema.pick(FIELDS);

export type PortalClientPatch = ReturnType<typeof portalClientPatchSchema.parse>;
export type PortalClientCreate = ReturnType<typeof portalClientCreateSchema.parse>;
