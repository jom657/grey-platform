/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    project: { findUnique: jest.fn() },
    whatsappGroup: { findUnique: jest.fn(), updateMany: jest.fn() },
    whatsappConnection: { upsert: jest.fn() },
    whatsappMessage: { findUnique: jest.fn(), upsert: jest.fn() },
    agencyConnection: { findUnique: jest.fn(), updateMany: jest.fn() },
  },
}));
jest.mock("../broadcaster", () => ({ broadcastMessage: jest.fn() }));
jest.mock("../message-handler", () => ({ createTaskFromMessage: jest.fn() }));
jest.mock("@/lib/agencies/connections", () => ({
  markConnectionBroken: jest.fn(),
  markConnectionHealthy: jest.fn(),
  verifyWebhookToken: (id: string, t: string) => t === `good-${id}`,
}));

import prisma from "@/lib/prisma";
import { markConnectionBroken, markConnectionHealthy } from "@/lib/agencies/connections";
import { POST } from "@/app/api/whatsapp/webhook/agency/[connectionId]/route";
import { createTaskFromMessage } from "../message-handler";
import { handleIncomingMessage, handleWhapiEvent } from "../whapi-webhook-handler";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const GROUP = { id: "g1", projectId: "p1", waGroupId: "1@g.us", defaultSubprojectId: null };
const MESSAGE = { id: "w1", type: "text", chat_id: "1@g.us", timestamp: 1, text: { body: "hello" } };

function agency(kind: "HOUSE" | "WHITE_LABEL", id = "a1") {
  // The project's own agency (Project.agencyId).
  db.project.findUnique.mockResolvedValue({ agency: { id, kind, name: "K", brandName: "K" } });
}

function call(token: string, body: unknown = {}) {
  return POST(
    new Request(`https://x.test/api/whatsapp/webhook/agency/c1?t=${token}`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ connectionId: "c1" }) },
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  db.whatsappGroup.findUnique.mockResolvedValue(GROUP);
  db.whatsappMessage.findUnique.mockResolvedValue(null);
  db.whatsappMessage.upsert.mockImplementation(async ({ create }) => ({
    ...create,
    id: "row1",
    isTaskCreated: false,
    taskId: null,
    timestamp: new Date(),
  }));
  db.agencyConnection.findUnique.mockResolvedValue({ agencyId: "a1", service: "WHATSAPP" });
});

describe("route", () => {
  it("an agency webhook with a bad token gets 401", async () => {
    const res = await call("bad");
    expect(res.status).toBe(401);
    expect(db.agencyConnection.findUnique).not.toHaveBeenCalled();
  });

  it("rejects a connection for another service", async () => {
    db.agencyConnection.findUnique.mockResolvedValue({ agencyId: "a1", service: "CALLRAIL" });
    expect((await call("good-c1")).status).toBe(404);
  });

  it("passes the agency to the handler", async () => {
    agency("WHITE_LABEL");
    const res = await call("good-c1", { messages: [MESSAGE] });
    expect(res.status).toBe(200);
    expect(db.whatsappMessage.upsert).toHaveBeenCalled();
  });
});

describe("statuses", () => {
  it("an agency status event updates its connection, not the default row", async () => {
    await handleWhapiEvent({ statuses: [{ status: "disconnected" }] }, { agencyId: "a1" });
    expect(db.whatsappConnection.upsert).not.toHaveBeenCalled();
    expect(markConnectionBroken).toHaveBeenCalledWith("a1", "WHATSAPP", expect.any(String));
  });

  it("a connected status clears it", async () => {
    await handleWhapiEvent({ statuses: [{ status: "connected" }] }, { agencyId: "a1" });
    expect(markConnectionHealthy).toHaveBeenCalledWith("a1", "WHATSAPP");
  });

  it("a pairing status leaves it alone", async () => {
    await handleWhapiEvent({ statuses: [{ status: "qr" }] }, { agencyId: "a1" });
    expect(markConnectionBroken).not.toHaveBeenCalled();
    expect(markConnectionHealthy).not.toHaveBeenCalled();
  });

  it("house status events still update the default row", async () => {
    await handleWhapiEvent({ statuses: [{ status: "connected" }] });
    expect(db.whatsappConnection.upsert).toHaveBeenCalled();
  });
});

describe("messages", () => {
  it("an agency's event can't store messages for another agency's group", async () => {
    agency("WHITE_LABEL", "other");
    expect(await handleIncomingMessage(MESSAGE, { agencyId: "a1" })).toBe("skipped");
    expect(db.whatsappMessage.upsert).not.toHaveBeenCalled();
  });

  it("our own webhook can't store messages for a white-label group", async () => {
    agency("WHITE_LABEL");
    expect(await handleIncomingMessage(MESSAGE)).toBe("skipped");
  });

  it("/task in a white-label group creates no task but the message is stored", async () => {
    agency("WHITE_LABEL");
    const outcome = await handleIncomingMessage(
      { ...MESSAGE, text: { body: "/task" }, context: { quoted_content: { body: "do it" } } },
      { agencyId: "a1" },
    );
    expect(outcome).toBe("stored");
    expect(createTaskFromMessage).not.toHaveBeenCalled();
  });

  it("a pin reaction in a white-label group creates no task", async () => {
    agency("WHITE_LABEL");
    db.whatsappMessage.findUnique.mockResolvedValue({ id: "row", isTaskCreated: false, content: "c", timestamp: new Date() });
    await handleIncomingMessage(
      { ...MESSAGE, action: { type: "reaction", emoji: "📌", target: "w0" } },
      { agencyId: "a1" },
    );
    expect(createTaskFromMessage).not.toHaveBeenCalled();
  });

  it("/task in a house group still creates a task", async () => {
    agency("HOUSE", "agency_magnet");
    await handleIncomingMessage({
      ...MESSAGE,
      text: { body: "/task" },
      context: { quoted_content: { body: "do it" } },
    });
    expect(createTaskFromMessage).toHaveBeenCalled();
  });
});
