/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    client: { findUnique: jest.fn(), findMany: jest.fn() },
    project: { findUnique: jest.fn() },
    whatsappGroup: { findUnique: jest.fn() },
    whatsappConnection: { findUnique: jest.fn() },
    whatsappMessage: { create: jest.fn() },
  },
}));

jest.mock("@/lib/whatsapp/provider", () => {
  const getProvider = jest.fn();
  return { getProvider, getProviderForProject: () => getProvider() };
});

jest.mock("@/lib/whatsapp/broadcaster", () => ({
  broadcastMessage: jest.fn(() => {}),
}));

jest.mock("../agent-send-rate-limit", () => ({
  checkAndRecordRateLimit: jest.fn(async () => ({ ok: true })),
}));

// The number's mode and phone (group-policy has its own tests): a FULL number here.
jest.mock("../group-policy", () => ({
  ...jest.requireActual("../group-policy"),
  groupAllowsManualSend: jest.fn(async () => true),
  projectNumberPhone: jest.fn(async () => "639170000000"),
}));
import { groupAllowsManualSend } from "../group-policy";

import prisma from "@/lib/prisma";
import { getProvider } from "@/lib/whatsapp/provider";
import { checkAndRecordRateLimit } from "../agent-send-rate-limit";
import { sendViaAgentKey, listClientsWithWhatsapp } from "../agent-send";

const clientFind = prisma.client.findUnique as jest.Mock;
const clientFindMany = prisma.client.findMany as jest.Mock;
const projectFind = prisma.project.findUnique as jest.Mock;
const groupFind = prisma.whatsappGroup.findUnique as jest.Mock;
const connFind = prisma.whatsappConnection.findUnique as jest.Mock;
const msgCreate = prisma.whatsappMessage.create as jest.Mock;
const providerMock = getProvider as jest.Mock;
const rateLimitMock = checkAndRecordRateLimit as jest.Mock;

const ORIGINAL_ENV = { ...process.env };
const API_KEY = {
  id: "k1",
  createdBy: { id: "u1", name: "Jomari Tacbil", email: "jom@test.com" },
};

beforeEach(() => {
  [
    clientFind,
    clientFindMany,
    projectFind,
    groupFind,
    connFind,
    msgCreate,
    providerMock,
    rateLimitMock,
  ].forEach((m) => m.mockReset());
  rateLimitMock.mockResolvedValue({ ok: true });
  clientFind.mockResolvedValue({
    id: "cln1",
    name: "Acme Corp",
    projectLink: { projectId: "prj1" },
  });
  projectFind.mockResolvedValue({ id: "prj1", name: "Acme SEO" });
  groupFind.mockResolvedValue({
    id: "g1",
    waGroupId: "12345@g.us",
    name: "Acme Support",
    projectId: "prj1",
  });
  connFind.mockResolvedValue({ phoneNumber: "639170000000" });
  msgCreate.mockResolvedValue({
    id: "msg1",
    content: "hi",
    senderName: "Jomari Tacbil (via Claude Code)",
    timestamp: new Date("2026-06-16T12:00:00Z"),
    isTaskCreated: false,
    taskId: null,
    isOutbound: true,
    mediaType: null,
    mediaUrl: null,
    mediaMimeType: null,
    mediaFilename: null,
  });
  providerMock.mockResolvedValue({
    sendTextToGroup: jest.fn(async () => ({ messageId: "wa-msg-1" })),
  });
});

afterAll(() => {
  process.env = ORIGINAL_ENV;
});

describe("sendViaAgentKey", () => {
  it("sends via clientId and attributes to key creator", async () => {
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      body: "hi",
    });
    expect(result).toEqual({
      ok: true,
      messageId: "msg1",
      groupName: "Acme Support",
    });
    expect(msgCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          senderName: "Jomari Tacbil (via Claude Code)",
          isOutbound: true,
          waMessageId: "wa-msg-1",
        }),
      })
    );
  });

  it("sends via projectId directly (no ClientProjectLink lookup)", async () => {
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      projectId: "prj1",
      body: "hi",
    });
    expect(result.ok).toBe(true);
    expect(clientFind).not.toHaveBeenCalled();
  });

  it("accepts both IDs when they resolve to the same group", async () => {
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      projectId: "prj1",
      body: "hi",
    });
    expect(result.ok).toBe(true);
  });

  it("rejects when clientId and projectId resolve to different groups", async () => {
    clientFind.mockResolvedValue({
      id: "cln1",
      name: "Acme",
      projectLink: { projectId: "prj-A" },
    });
    groupFind
      .mockResolvedValueOnce({
        id: "gA",
        waGroupId: "A@g.us",
        name: "A Group",
        projectId: "prj-A",
      })
      .mockResolvedValueOnce({
        id: "gB",
        waGroupId: "B@g.us",
        name: "B Group",
        projectId: "prj-B",
      });
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      projectId: "prj-B",
      body: "hi",
    });
    expect(result).toEqual({
      ok: false,
      error: "clientId and projectId resolve to different groups",
      code: "AMBIGUOUS",
    });
  });

  it("rejects when neither clientId nor projectId provided", async () => {
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      body: "hi",
    });
    expect(result).toEqual({
      ok: false,
      error: "Provide either clientId or projectId",
      code: "MISSING_TARGET",
    });
  });

  it("rejects when project has no linked WhatsApp group", async () => {
    groupFind.mockResolvedValue(null);
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      body: "hi",
    });
    expect(result).toEqual({
      ok: false,
      error: "Project has no WhatsApp group linked",
      code: "NO_GROUP",
    });
  });

  it("rejects empty and too-long bodies", async () => {
    const empty = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      body: "   ",
    });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe("BAD_BODY");

    const tooLong = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      body: "x".repeat(4001),
    });
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.code).toBe("BAD_BODY");
  });

  it("rejects on a READ_ONLY number without calling WhatsApp", async () => {
    (groupAllowsManualSend as jest.Mock).mockResolvedValueOnce(false);
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      body: "hi",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("WHITE_LABEL_BLOCKED");
    expect(providerMock).not.toHaveBeenCalled();
  });

  it("rejects when rate-limited and passes retryAfterSec through", async () => {
    rateLimitMock.mockResolvedValue({
      ok: false,
      retryAfterSec: 42,
      window: "min",
    });
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      body: "hi",
    });
    expect(result).toEqual({
      ok: false,
      error: "Rate limit: 3/min exceeded. Retry after 42s.",
      code: "RATE_LIMIT",
      retryAfterSec: 42,
    });
  });

  it("falls back to email prefix when creator's name is null", async () => {
    const result = await sendViaAgentKey({
      apiKey: {
        id: "k1",
        createdBy: { id: "u1", name: null, email: "alice@test.com" },
      },
      clientId: "cln1",
      body: "hi",
    });
    expect(result.ok).toBe(true);
    expect(msgCreate.mock.calls[0][0].data.senderName).toBe(
      "alice (via Claude Code)"
    );
  });

  it("passes provider errors through as SEND_FAILED", async () => {
    providerMock.mockResolvedValue({
      sendTextToGroup: jest.fn(async () => {
        throw new Error("Whapi 429");
      }),
    });
    const result = await sendViaAgentKey({
      apiKey: API_KEY,
      clientId: "cln1",
      body: "hi",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("SEND_FAILED");
      expect(result.error).toMatch(/Whapi 429/);
    }
  });
});

describe("listClientsWithWhatsapp", () => {
  it("returns clients with linked WA groups, ordered by name", async () => {
    clientFindMany.mockResolvedValue([
      {
        id: "cln-A",
        name: "Acme",
        projectLink: {
          project: {
            id: "prj-A",
            name: "Acme SEO",
            whatsappGroup: { name: "Acme Support", waGroupId: "A@g.us" },
          },
        },
      },
      {
        id: "cln-B",
        name: "Beta",
        projectLink: {
          project: {
            id: "prj-B",
            name: "Beta Ads",
            whatsappGroup: null,
          },
        },
      },
      {
        id: "cln-C",
        name: "Cypress",
        projectLink: null,
      },
    ]);
    const result = await listClientsWithWhatsapp();
    expect(result).toEqual([
      {
        clientId: "cln-A",
        clientName: "Acme",
        projectId: "prj-A",
        projectName: "Acme SEO",
        groupName: "Acme Support",
        groupJid: "A@g.us",
        provider: "whapi",
      },
    ]);
  });

  it("returns empty array when no clients have WA", async () => {
    clientFindMany.mockResolvedValue([]);
    const result = await listClientsWithWhatsapp();
    expect(result).toEqual([]);
  });
});
