/** @jest-environment node */
// What the AI agent page sends to the browser: an agency user's page data never names our team's use.
import type { ReactElement } from "react";

const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth() }));
jest.mock("next/navigation", () => ({ redirect: jest.fn() }));
jest.mock("@/lib/agency-agents/enabled", () => ({ loadAgentAvailable: async () => true }));
const getAgentUsage = jest.fn();
jest.mock("@/actions/agency-agent-chat", () => ({ getAgentUsage: () => getAgentUsage() }));
jest.mock("@/components/agency-agents/AgencyAgentsWorkspace", () => ({ AgencyAgentsWorkspace: function AgencyAgentsWorkspace() {} }));
jest.mock("@/components/agency-agents/AgentUsageCard", () => ({ AgentUsageCard: function AgentUsageCard() {} }));

import PortalAgentsPage from "../agents/page";

const usage = { runs: 1, cap: 200, images: 0, imageCap: 100, report: {} };

async function usageCardProps() {
  const page = (await PortalAgentsPage()) as ReactElement<{ children: unknown[] }>;
  const card = page.props.children.find(
    (c) => ((c as ReactElement | null)?.type as { name?: string } | undefined)?.name === "AgentUsageCard",
  ) as ReactElement<Record<string, unknown>>;
  return card.props;
}

it("an agency user's page data has no teamUse key at all", async () => {
  portalAuth.mockResolvedValue({ viewer: "agency", userId: "u", agencyId: "A", agencyRole: "OWNER", canWrite: true });
  getAgentUsage.mockResolvedValue(usage);
  expect(Object.keys(await usageCardProps())).not.toContain("teamUse");
});

it("our team gets its own use", async () => {
  portalAuth.mockResolvedValue({ viewer: "team", userId: "t", agencyId: "A", teamRole: "ADMIN", canWrite: true });
  getAgentUsage.mockResolvedValue({ ...usage, teamUse: { images: 4, dataUsd: 1.2 } });
  expect((await usageCardProps()).teamUse).toEqual({ images: 4, dataUsd: 1.2 });
});
