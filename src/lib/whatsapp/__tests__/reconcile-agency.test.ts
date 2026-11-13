/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    whatsappGroup: { findMany: jest.fn(), update: jest.fn() },
    whatsappMessage: { findFirst: jest.fn(async () => null) },
  },
}));
jest.mock("@/lib/agencies/agency", () => ({ getAgencyForProject: jest.fn() }));
jest.mock("@/lib/agencies/connections", () => ({ getConnectionSecrets: jest.fn() }));
jest.mock("../provider/whapi", () => ({ listWhapiChatMessages: jest.fn(async () => []) }));
jest.mock("../whapi-webhook-handler", () => ({ handleIncomingMessage: jest.fn() }));

import prisma from "@/lib/prisma";
import { getAgencyForProject } from "@/lib/agencies/agency";
import { getConnectionSecrets } from "@/lib/agencies/connections";
import { listWhapiChatMessages } from "../provider/whapi";
import { reconcileWhatsappGroups } from "../reconcile";

const group = { id: "g1", projectId: "p1", waGroupId: "1@g.us", name: "G", createdAt: new Date() };

beforeEach(() => {
  jest.clearAllMocks();
  (prisma.whatsappGroup.findMany as jest.Mock).mockResolvedValue([group]);
});

it("reads a white-label group with the agency's token", async () => {
  (getAgencyForProject as jest.Mock).mockResolvedValue({ id: "a1", kind: "WHITE_LABEL" });
  (getConnectionSecrets as jest.Mock).mockResolvedValue({ token: "tok" });
  await reconcileWhatsappGroups();
  expect((listWhapiChatMessages as jest.Mock).mock.calls[0][2]).toBe("tok");
});

it("reports a white-label group with no connection and never reads it with our token", async () => {
  (getAgencyForProject as jest.Mock).mockResolvedValue({ id: "a1", kind: "WHITE_LABEL" });
  (getConnectionSecrets as jest.Mock).mockRejectedValue(new Error("no connection"));
  const r = await reconcileWhatsappGroups();
  expect(r.groups[0].error).toBe("no connection");
  expect(listWhapiChatMessages).not.toHaveBeenCalled();
});

it("reads a house group with our own token", async () => {
  (getAgencyForProject as jest.Mock).mockResolvedValue({ id: "h", kind: "HOUSE" });
  await reconcileWhatsappGroups();
  expect((listWhapiChatMessages as jest.Mock).mock.calls[0][2]).toBeUndefined();
});
