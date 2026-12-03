// Prefix on an error message when a project is already linked to a different
// client (the inline project picker shows a reassign confirm). Lives outside the
// "use server" action files because those may only export async functions.
export const LINK_CONFLICT_MARKER = "LINK_CONFLICT";
