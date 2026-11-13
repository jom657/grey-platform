export function newClientAgencyError(agencyId: string | null | undefined): string | null {
  return agencyId ? null : "Choose an agency for the new client";
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validates a new client's contact email. House clients need one for portal
 * access. White-label clients never hear from us, so it's optional for them.
 */
export function newClientEmailError(
  email: string,
  agencyKind: "HOUSE" | "WHITE_LABEL",
): string | null {
  const trimmed = email.trim();
  if (!trimmed && agencyKind === "WHITE_LABEL") return null;
  return EMAIL.test(trimmed) ? null : "Enter a valid contact email for the new client";
}
