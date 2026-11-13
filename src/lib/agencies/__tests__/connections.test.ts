/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agencyConnection: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      upsert: jest.fn(),
      updateMany: jest.fn(),
    },
  },
}));

import prisma from "@/lib/prisma";
import {
  AgencyConnectionError,
  getConnectionSecrets,
  listConnections,
  markConnectionBroken,
  saveConnection,
  verifyWebhookToken,
  webhookTokenFor,
} from "../connections";

const db = prisma as unknown as {
  agencyConnection: {
    findUnique: jest.Mock;
    findMany: jest.Mock;
    upsert: jest.Mock;
    updateMany: jest.Mock;
  };
};

const ENV = { ...process.env };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.AGENT_ENCRYPTION_KEY = "a".repeat(64);
  process.env.AUTH_SECRET = "test-auth-secret";
});
afterAll(() => {
  process.env = ENV;
});

describe("getConnectionSecrets", () => {
  it("throws AgencyConnectionError when the connection is missing", async () => {
    db.agencyConnection.findUnique.mockResolvedValue(null);
    await expect(getConnectionSecrets("a1", "WHATSAPP")).rejects.toBeInstanceOf(AgencyConnectionError);
  });

  it("throws AgencyConnectionError when the connection is broken", async () => {
    db.agencyConnection.findUnique.mockResolvedValue({
      status: "BROKEN",
      secretsEnc: "x",
      agency: { name: "Kogan LLC" },
    });
    await expect(getConnectionSecrets("a1", "WHATSAPP")).rejects.toBeInstanceOf(AgencyConnectionError);
  });

  it("names the agency and service in the error", async () => {
    db.agencyConnection.findUnique.mockResolvedValue({
      status: "BROKEN",
      secretsEnc: "x",
      agency: { name: "Kogan LLC" },
    });
    await expect(getConnectionSecrets("a1", "WHATSAPP")).rejects.toMatchObject({
      service: "WHATSAPP",
      agencyName: "Kogan LLC",
    });
  });
});

describe("saveConnection", () => {
  it("round-trips secrets through encryption and never stores plaintext", async () => {
    await saveConnection("a1", "CALLRAIL", { apiKey: "secret-value" }, null);
    const { create } = db.agencyConnection.upsert.mock.calls[0][0];
    expect(create.secretsEnc).not.toContain("secret-value");

    db.agencyConnection.findUnique.mockResolvedValue({
      status: "CONNECTED",
      secretsEnc: create.secretsEnc,
      agency: { name: "Kogan LLC" },
    });
    expect(await getConnectionSecrets("a1", "CALLRAIL")).toEqual({ apiKey: "secret-value" });
  });

  it("clears a broken status when saved again", async () => {
    await saveConnection("a1", "CALLRAIL", { apiKey: "k" }, "label");
    const { update } = db.agencyConnection.upsert.mock.calls[0][0];
    expect(update).toMatchObject({ status: "CONNECTED", lastError: null, label: "label" });
  });
});

describe("markConnectionBroken", () => {
  it("stores the status and error", async () => {
    db.agencyConnection.updateMany.mockResolvedValue({ count: 1 });
    await markConnectionBroken("a1", "WHATSAPP", "logged out");
    expect(db.agencyConnection.updateMany).toHaveBeenCalledWith({
      where: { agencyId: "a1", service: "WHATSAPP", status: "CONNECTED" },
      data: { status: "BROKEN", lastError: "logged out" },
    });
  });
});

describe("listConnections", () => {
  it("never selects the secrets", async () => {
    db.agencyConnection.findMany.mockResolvedValue([]);
    await listConnections("a1");
    expect(db.agencyConnection.findMany.mock.calls[0][0].select.secretsEnc).toBeUndefined();
  });
});

describe("webhook tokens", () => {
  it("verifyWebhookToken rejects a token from another connection", () => {
    expect(verifyWebhookToken("c1", webhookTokenFor("c2"))).toBe(false);
    expect(verifyWebhookToken("c1", webhookTokenFor("c1"))).toBe(true);
  });

  it("rejects an empty or short token without throwing", () => {
    expect(verifyWebhookToken("c1", "")).toBe(false);
    expect(verifyWebhookToken("c1", "abc")).toBe(false);
  });

  it("refuses to issue a token with no AUTH_SECRET", () => {
    delete process.env.AUTH_SECRET;
    expect(() => webhookTokenFor("c1")).toThrow();
  });
});
