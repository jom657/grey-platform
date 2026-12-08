// Client-safe: the one read-only message a team MEMBER sees in an agency's portal.
// Re-exported by write-guard.ts (server) so actions and components share one string.
export const TEAM_READ_ONLY = "Only admins and managers can change this";
