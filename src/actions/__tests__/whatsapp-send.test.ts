/**
 * @jest-environment node
 */
jest.mock("@/lib/whatsapp/connection", () => ({
  connect: jest.fn(),
  disconnect: jest.fn(),
  getSocket: jest.fn(),
  getStatus: jest.fn(async () => ({ status: "DISCONNECTED", phoneNumber: null })),
  autoConnect: jest.fn(),
}));

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => ({ user: { id: "u1", name: "Alice" } })),
}));

import { sendWhatsappMessage } from "../whatsapp";

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn() },
    project: { findUnique: jest.fn() },
    whatsappGroup: { findUnique: jest.fn() },
    whatsappConnection: { findUnique: jest.fn() },
    whatsappMessage: { create: jest.fn() },
  },
}));

jest.mock("@/lib/whatsapp/provider", () => ({
  getProvider: jest.fn(),
  getProviderForProject: jest.fn((...a: unknown[]) => (jest.requireMock("@/lib/whatsapp/provider") as { getProvider: (...x: unknown[]) => unknown }).getProvider(...a)),
}));

jest.mock("@/lib/whatsapp/broadcaster", () => ({
  broadcastMessage: jest.fn(async () => {}),
}));

// The number's mode and phone (group-policy has its own tests): FULL by default here.
jest.mock("@/lib/whatsapp/group-policy", () => ({
  ...jest.requireActual("@/lib/whatsapp/group-policy"),
  groupAllowsManualSend: jest.fn(async () => true),
  projectNumberPhone: jest.fn(async () => "639170000000"),
}));
import { groupAllowsManualSend } from "@/lib/whatsapp/group-policy";

import prisma from "@/lib/prisma";
import { getProvider } from "@/lib/whatsapp/provider";

const userFind = prisma.user.findUnique as jest.Mock;
const projectFind = prisma.project.findUnique as jest.Mock;
const groupFind = prisma.whatsappGroup.findUnique as jest.Mock;
const connFind = prisma.whatsappConnection.findUnique as jest.Mock;
const msgCreate = prisma.whatsappMessage.create as jest.Mock;
const providerMock = getProvider as jest.Mock;

const ORIGINAL = { ...process.env };

beforeEach(() => {
  [userFind, projectFind, groupFind, connFind, msgCreate, providerMock].forEach((m) =>
    m.mockReset()
  );
  userFind.mockResolvedValue({ id: "u1", role: "MEMBER" });
  projectFind.mockResolvedValue({
    id: "p1",
    members: [{ id: "u1" }],
    ownerId: "owner1",
  });
  groupFind.mockResolvedValue({
    id: "g1",
    waGroupId: "12345@g.us",
    projectId: "p1",
  });
  connFind.mockResolvedValue({ phoneNumber: "639170000000" });
  msgCreate.mockResolvedValue({
    id: "row-1",
    senderName: "Alice (via MagnetOS)",
    content: "hello team",
    timestamp: new Date("2026-06-11T12:00:00Z"),
    isTaskCreated: false,
    taskId: null,
  });
});

afterAll(() => {
  process.env = ORIGINAL;
});

describe("sendWhatsappMessage", () => {
  it("sends, inserts the outbound row, returns ok with row id", async () => {
    const sendMock = jest.fn(async () => ({ messageId: "wa-msg-out" }));
    providerMock.mockResolvedValue({ sendTextToGroup: sendMock });

    const result = await sendWhatsappMessage("p1", "hello team");

    expect(result).toEqual({ ok: true, messageId: "row-1" });
    expect(sendMock).toHaveBeenCalledWith({
      groupJid: "12345@g.us",
      body: "hello team",
    });
    expect(msgCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          waMessageId: "wa-msg-out",
          groupId: "g1",
          content: "hello team",
          isOutbound: true,
          senderPhone: "639170000000",
        }),
      })
    );
  });

  it("returns error when project has no linked group", async () => {
    groupFind.mockResolvedValue(null);
    const result = await sendWhatsappMessage("p1", "hi");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/no whatsapp group/i);
  });

  it("returns error when body is empty", async () => {
    const result = await sendWhatsappMessage("p1", "   ");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/empty/i);
  });

  it("returns error when body exceeds 4000 chars", async () => {
    const result = await sendWhatsappMessage("p1", "x".repeat(4001));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/too long/i);
  });

  it("returns error when caller is not a project member", async () => {
    projectFind.mockResolvedValue({
      id: "p1",
      members: [],
      ownerId: "owner-other",
    });
    const result = await sendWhatsappMessage("p1", "hi");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/unauthorized|not a member/i);
  });

  it("refuses on a READ_ONLY number (no provider call)", async () => {
    (groupAllowsManualSend as jest.Mock).mockResolvedValueOnce(false);
    const result = await sendWhatsappMessage("p1", "hi");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/read only/i);
    expect(providerMock).not.toHaveBeenCalled();
  });

  it("returns error when provider throws", async () => {
    providerMock.mockResolvedValue({
      sendTextToGroup: jest.fn(async () => {
        throw new Error("network down");
      }),
    });
    const result = await sendWhatsappMessage("p1", "hi");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/network down/i);
    expect(msgCreate).not.toHaveBeenCalled();
  });
});
