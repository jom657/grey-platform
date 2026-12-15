// The readable text for the submission helpers' error codes, shared by the portal and team actions.
export function intakeErrorText(code: "not_found" | "already_reviewed"): string {
  return code === "not_found" ? "Not found." : "Already reviewed.";
}

/**
 * The line under the public start form after the server returned field errors. An error on a
 * question the page isn't showing means the form changed since the page loaded. No server
 * imports: the client form uses this.
 */
export function submitErrorMessage(fieldErrors: Record<string, string>, shownKeys: string[]): string {
  const shown = new Set(shownKeys);
  const keys = Object.keys(fieldErrors).filter((k) => k !== "_form");
  if (keys.some((k) => !shown.has(k))) return "This form was updated. Reload the page and try again.";
  if (fieldErrors._form) return fieldErrors._form;
  return "Please fill in the highlighted fields.";
}
