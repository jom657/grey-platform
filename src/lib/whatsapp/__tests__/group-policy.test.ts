/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    client: { findUnique: jest.fn() },
    project: { findUnique: jest.fn() },
    whatsappGroup: { findUnique: jest.fn() },
    whatsappConnection: { findUnique: jest.fn() },
    whatsappMessage: { create: jest.fn() },
    agencyConnection: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/whatsapp/provider", () => ({ getProviderForProject: jest.fn() }));
jest.mock("@/lib/whatsapp/broadcaster", () => ({ broadcastMessage: jest.fn() }));
jest.mock("../agent-send-rate-limit", () => ({
  checkAndRecordRateLimit: jest.fn(async () => ({ ok: true })),
}));

import prisma from "@/lib/prisma";
import { getProviderForProject } from "@/lib/whatsapp/provider";
import {
  sendAgencyLeadMessage,
  sendSystemMessageToProject,
  sendViaAgentKey,
} from "../agent-send";
import { groupAllowsManualSend } from "../group-policy";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const send = jest.fn(async () => ({ messageId: "wa1" }));
const GROUP = { id: "g1", waGroupId: "1@g.us", name: "G", projectId: "p1" };
const KEY = { id: "k", createdBy: { id: "u", name: "A", email: "a@b.c" } };

// The project's own agency (Project.agencyId); null = a client-less house project.
function project(kind: "HOUSE" | "WHITE_LABEL" | null) {
  const k = kind ?? "HOUSE";
  db.project.findUnique.mockResolvedValue({
    agency: { id: k === "HOUSE" ? "agency_magnet" : "a1", kind: k, name: "Kogan", brandName: "Kogan LLC" },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.WHATSAPP_PROVIDER = "whapi";
  db.whatsappGroup.findUnique.mockResolvedValue(GROUP);
  db.whatsappConnection.findUnique.mockResolvedValue({ phoneNumber: "111" });
  db.whatsappMessage.create.mockResolvedValue({ id: "m1", senderName: "x", content: "c", timestamp: new Date() });
  db.agencyConnection.findUnique.mockResolvedValue({ label: "15551234567" });
  (getProviderForProject as jest.Mock).mockResolvedValue({ sendTextToGroup: send });
});

describe("groupAllowsManualSend", () => {
  it("is false for a white-label project", async () => {
    project("WHITE_LABEL");
    expect(await groupAllowsManualSend("p1")).toBe(false);
  });

  it("is true for house and internal projects", async () => {
    project("HOUSE");
    expect(await groupAllowsManualSend("p1")).toBe(true);
    project(null);
    expect(await groupAllowsManualSend("p1")).toBe(true);
  });
});

describe("sends", () => {
  it("sendSystemMessageToProject is blocked for a white-label project", async () => {
    project("WHITE_LABEL");
    expect(await sendSystemMessageToProject({ projectId: "p1", body: "hi" })).toMatchObject({
      ok: false,
      code: "WHITE_LABEL_BLOCKED",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("sendViaAgentKey is blocked for a white-label project", async () => {
    project("WHITE_LABEL");
    expect(await sendViaAgentKey({ apiKey: KEY, projectId: "p1", body: "hi" })).toMatchObject({
      ok: false,
      code: "WHITE_LABEL_BLOCKED",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("house project sends are unchanged", async () => {
    project("HOUSE");
    expect(await sendSystemMessageToProject({ projectId: "p1", body: "hi" })).toMatchObject({ ok: true });
    expect(send).toHaveBeenCalled();
    expect(db.whatsappMessage.create.mock.calls[0][0].data.senderPhone).toBe("111");
  });

  it("sendAgencyLeadMessage sends through the agency's number with the brand as sender", async () => {
    project("WHITE_LABEL");
    expect(await sendAgencyLeadMessage({ projectId: "p1", body: "lead" })).toMatchObject({ ok: true });
    expect(getProviderForProject).toHaveBeenCalledWith("p1");
    const { data } = db.whatsappMessage.create.mock.calls[0][0];
    expect(data.senderName).toBe("Kogan LLC");
    expect(data.senderPhone).toBe("15551234567");
  });

  it("sendAgencyLeadMessage refuses a house project", async () => {
    project("HOUSE");
    expect(await sendAgencyLeadMessage({ projectId: "p1", body: "lead" })).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
  });

  it("sendAgencyLeadMessage reports a project with no group", async () => {
    project("WHITE_LABEL");
    db.whatsappGroup.findUnique.mockResolvedValue(null);
    expect(await sendAgencyLeadMessage({ projectId: "p1", body: "lead" })).toMatchObject({
      ok: false,
      code: "NO_GROUP",
    });
  });
});
