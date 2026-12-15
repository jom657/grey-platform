// The readable text for the submission helpers' error codes, shared by the portal and team actions.
export function intakeErrorText(code: "not_found" | "already_reviewed"): string {
  return code === "not_found" ? "Not found." : "Already reviewed.";
}
