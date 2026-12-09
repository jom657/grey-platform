// What the Join button says when signing in with the invite fails. A refused token (the credentials
// provider returned nothing) is a dead link; anything else (network, server) is worth another try.
export const DEAD_LINK_MESSAGE = "This invite is no longer active.";
export const TRY_AGAIN_MESSAGE = "Something went wrong. Try again.";

export function joinErrorMessage(result: { error?: string | null } | undefined | null): string | null {
  if (!result) return TRY_AGAIN_MESSAGE;
  if (!result.error) return null;
  return result.error === "CredentialsSignin" ? DEAD_LINK_MESSAGE : TRY_AGAIN_MESSAGE;
}
