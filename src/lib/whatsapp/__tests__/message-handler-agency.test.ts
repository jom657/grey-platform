/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    whatsappGroup: { findUnique: jest.fn() },
    whatsappMessage: { findFirst: jest.fn(), upsert: jest.fn(), create: jest.fn() },
  },
}));
jest.mock("../group-policy", () => ({ whiteLabelAgencyId: jest.fn() }));
jest.mock("../broadcaster", () => ({ broadcastMessage: jest.fn() }));
jest.mock("../connection", () => ({ getSocket: jest.fn() }));
jest.mock("../ai-task-agent", () => ({ generateTaskFromMessages: jest.fn() }));

import prisma from "@/lib/prisma";
import { whiteLabelAgencyId } from "../group-policy";
import { handleIncomingMessages } from "../message-handler";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

const pin = {
  key: { remoteJid: "1@g.us", id: "r1", fromMe: false },
  message: { reactionMessage: { text: "📌", key: { id: "target" } } },
};

beforeEach(() => {
  jest.clearAllMocks();
  db.whatsappGroup.findUnique.mockResolvedValue({ id: "g1", projectId: "p1", defaultSubprojectId: null });
  db.whatsappMessage.findFirst.mockResolvedValue(null);
});

it("ignores every event from a white-label group on our Baileys number", async () => {
  (whiteLabelAgencyId as jest.Mock).mockResolvedValue("a1");
  await handleIncomingMessages({ messages: [pin] as never, type: "notify" });
  expect(whiteLabelAgencyId).toHaveBeenCalledWith("p1");
  expect(db.whatsappMessage.findFirst).not.toHaveBeenCalled();
});

it("still handles house groups", async () => {
  (whiteLabelAgencyId as jest.Mock).mockResolvedValue(null);
  await handleIncomingMessages({ messages: [pin] as never, type: "notify" });
  expect(db.whatsappMessage.findFirst).toHaveBeenCalled();
});
