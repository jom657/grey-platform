// The one place that decides who sees and writes which agent work.
// AGENCY chats and work belong to the agency; TEAM ones are our own team's
// private work on that agency and an agency user must never see them.
// Every read and write of AgentChat, AgentDeliverable, AgentProposal,
// AgentChatMessage and AgentFile goes through this file.
// Fail closed: anything that is not clearly a team viewer is an agency viewer.
import type { AgentAccess } from "@prisma/client";
import type { PortalContext } from "@/lib/auth";

function isTeam(me: PortalContext): boolean {
  return me.viewer === "team";
}

/** The access level a chat made by this viewer gets. */
export function accessFor(me: PortalContext): AgentAccess {
  return isTeam(me) ? "TEAM" : "AGENCY";
}

/** Where-clause part for AgentChat, AgentDeliverable and AgentProposal. */
export function visibleWork(me: PortalContext): { access?: "AGENCY" } {
  return isTeam(me) ? {} : { access: "AGENCY" };
}

/** Where-clause part for rows that hang off a chat (AgentChatMessage, AgentFile). */
export function visibleInChat(me: PortalContext): { chat?: { access: "AGENCY" } } {
  return isTeam(me) ? {} : { chat: { access: "AGENCY" } };
}

/** The same rule for a run's own tools, from the run's access level. */
export function runSees(access: AgentAccess): { access?: "AGENCY" } {
  return access === "TEAM" ? {} : { access: "AGENCY" };
}

/**
 * May this viewer create, send or stop in a chat of this access level?
 * Agency users: never in TEAM chats; otherwise `me.canWrite`.
 * Team ADMIN / MANAGER: both levels. Team MEMBER: TEAM chats only.
 */
export function canWriteInChat(me: PortalContext, access: AgentAccess): boolean {
  if (!isTeam(me)) return access === "AGENCY" && me.canWrite === true;
  if (me.canWrite) return true;
  return me.teamRole === "MEMBER" && access === "TEAM";
}
