/**
 * @jest-environment node
 */
// Every group runs on its agency's own number (Magnet's included, Task B0). The
// number's mode decides what the team may do: READ_ONLY (default for every
// agency) carries only lead messages; FULL (set by a platform admin, Magnet's
// number) allows sends, system messages, /task and pin.
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    client: { findUnique: jest.fn() },
    project: { findUnique: jest.fn() },
    whatsappGroup: { findUnique: jest.fn() },
    whatsappMessage: { create: jest.fn() },
    agencyConnection: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/agents/security/crypto", () => ({ decryptKey: (s: string) => s.replace(/^enc:/, "") }));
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
import { groupAllowsManualSend, whatsappModeFor } from "../group-policy";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const send = jest.fn(async () => ({ messageId: "wa1" }));
const GROUP = { id: "g1", waGroupId: "1@g.us", name: "G", projectId: "p1" };
const KEY = { id: "k", createdBy: { id: "u", name: "A", email: "a@b.c" } };

/** WhatsApp connections by agency: mode (or absent = not connected) and phone. */
let numbers: Record<string, { mode?: string; phone: string }> = {};

// The project's own agency (Project.agencyId).
function project(agencyId: "agency_magnet" | "a1") {
  const kind = agencyId === "agency_magnet" ? "HOUSE" : "WHITE_LABEL";
  db.project.findUnique.mockResolvedValue({
    agencyId,
    agency: { id: agencyId, kind, name: "Kogan", brandName: "Kogan LLC" },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  numbers = {
    agency_magnet: { mode: "FULL", phone: "111" },
    a1: { phone: "15551234567" },
  };
  db.whatsappGroup.findUnique.mockResolvedValue(GROUP);
  db.whatsappMessage.create.mockResolvedValue({ id: "m1", senderName: "x", content: "c", timestamp: new Date() });
  db.agencyConnection.findUnique.mockImplementation(
    async ({ where }: { where: { agencyId_service: { agencyId: string; service: string } } }) => {
      const n = numbers[where.agencyId_service.agencyId];
      if (!n || where.agencyId_service.service !== "WHATSAPP") return null;
      const secrets = n.mode ? { token: "t", mode: n.mode } : { token: "t" };
      return { label: n.phone, secretsEnc: `enc:${JSON.stringify(secrets)}` };
    },
  );
  (getProviderForProject as jest.Mock).mockResolvedValue({ sendTextToGroup: send });
});

describe("whatsappModeFor", () => {
  it("is FULL only when the connection says so", async () => {
    expect(await whatsappModeFor("agency_magnet")).toBe("FULL");
  });

  it("another agency's number is READ_ONLY by default", async () => {
    expect(await whatsappModeFor("a1")).toBe("READ_ONLY");
  });

  it("no connection is READ_ONLY", async () => {
    expect(await whatsappModeFor("nobody")).toBe("READ_ONLY");
  });
});

describe("groupAllowsManualSend", () => {
  it("is false on another agency's READ_ONLY number", async () => {
    project("a1");
    expect(await groupAllowsManualSend("p1")).toBe(false);
  });

  it("is true on Magnet's FULL number", async () => {
    project("agency_magnet");
    expect(await groupAllowsManualSend("p1")).toBe(true);
  });

  it("follows the mode, not the agency: Magnet's number left READ_ONLY is read only", async () => {
    numbers.agency_magnet.mode = undefined;
    project("agency_magnet");
    expect(await groupAllowsManualSend("p1")).toBe(false);
  });

  it("another agency set to FULL by an admin may send", async () => {
    numbers.a1.mode = "FULL";
    project("a1");
    expect(await groupAllowsManualSend("p1")).toBe(true);
  });
});

describe("sends", () => {
  it("sendSystemMessageToProject is blocked on a READ_ONLY number", async () => {
    project("a1");
    expect(await sendSystemMessageToProject({ projectId: "p1", body: "hi" })).toMatchObject({
      ok: false,
      code: "WHITE_LABEL_BLOCKED",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("sendViaAgentKey is blocked on a READ_ONLY number", async () => {
    project("a1");
    expect(await sendViaAgentKey({ apiKey: KEY, projectId: "p1", body: "hi" })).toMatchObject({
      ok: false,
      code: "WHITE_LABEL_BLOCKED",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("Magnet's FULL number sends through its agency connection, with its phone", async () => {
    project("agency_magnet");
    expect(await sendSystemMessageToProject({ projectId: "p1", body: "hi" })).toMatchObject({ ok: true });
    expect(getProviderForProject).toHaveBeenCalledWith("p1");
    expect(send).toHaveBeenCalled();
    expect(db.whatsappMessage.create.mock.calls[0][0].data.senderPhone).toBe("111");
  });

  it("sendAgencyLeadMessage sends through the agency's number with the brand as sender", async () => {
    project("a1");
    expect(await sendAgencyLeadMessage({ projectId: "p1", body: "lead" })).toMatchObject({ ok: true });
    expect(getProviderForProject).toHaveBeenCalledWith("p1");
    const { data } = db.whatsappMessage.create.mock.calls[0][0];
    expect(data.senderName).toBe("Kogan LLC");
    expect(data.senderPhone).toBe("15551234567");
  });

  it("sendAgencyLeadMessage reports a project with no group", async () => {
    project("a1");
    db.whatsappGroup.findUnique.mockResolvedValue(null);
    expect(await sendAgencyLeadMessage({ projectId: "p1", body: "lead" })).toMatchObject({
      ok: false,
      code: "NO_GROUP",
    });
  });

  it("OUTBOUND_MODE=off: a FULL number's send is refused before WhatsApp is called", async () => {
    const prev = process.env.OUTBOUND_MODE;
    process.env.OUTBOUND_MODE = "off";
    project("agency_magnet");
    const sendGuarded = jest.fn(async (input: { groupJid: string }) => {
      const { assertOutboundAllowed } = jest.requireActual("@/lib/platform/outbound");
      assertOutboundAllowed("whatsapp", input.groupJid);
      return { messageId: "x" };
    });
    (getProviderForProject as jest.Mock).mockResolvedValue({ sendTextToGroup: sendGuarded });
    const r = await sendSystemMessageToProject({ projectId: "p1", body: "hi" });
    expect(r.ok).toBe(false);
    expect(db.whatsappMessage.create).not.toHaveBeenCalled();
    process.env.OUTBOUND_MODE = prev;
  });
});
