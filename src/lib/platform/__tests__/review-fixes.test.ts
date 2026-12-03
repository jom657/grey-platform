// Fixes from the Task 1–2 review: each one reproduces a path that still
// reached a real client or live data with safe mode on.
const driveCreate = jest.fn();
const driveList = jest.fn(async () => ({ data: { files: [] } }));
const drivePermCreate = jest.fn();
jest.mock("googleapis", () => {
  const drive = {
    files: { create: driveCreate, list: driveList, update: jest.fn(), get: jest.fn() },
    permissions: { create: drivePermCreate },
  };
  return {
    google: {
      auth: { OAuth2: jest.fn(() => ({ setCredentials: jest.fn(), getAccessToken: jest.fn(async () => ({ token: "t" })) })) },
      drive: jest.fn(() => drive),
    },
  };
});

const poolQuery = jest.fn();
jest.mock("pg", () => ({ Pool: jest.fn(() => ({ query: poolQuery, on: jest.fn() })) }));

const prismaMock = {
  clientAccount: {
    findUnique: jest.fn(async () => ({ id: "ca1", businessName: "Real Biz", contactEmail: "owner@realbiz.com", stripeCustomerId: null })),
    update: jest.fn(),
  },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));
jest.mock("@/lib/agents/auth", () => ({ requireAdmin: jest.fn(async () => ({ id: "u1" })), requireAdminOrManager: jest.fn() }));
const stripeMock = {
  customers: { create: jest.fn(async () => ({ id: "cus_new" })) },
  invoices: { create: jest.fn(), finalizeInvoice: jest.fn(), sendInvoice: jest.fn() },
  invoiceItems: { create: jest.fn() },
};
jest.mock("@/lib/stripe/client", () => ({ getStripe: () => stripeMock, isStripeConfigured: () => true }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/whatsapp/connection", () => ({ getSocket: jest.fn() }));
jest.mock("@/lib/whatsapp/ai-task-agent", () => ({ generateTaskFromMessages: jest.fn() }));
jest.mock("@/lib/whatsapp/broadcaster", () => ({ broadcastMessage: jest.fn() }));
jest.mock("@/lib/whatsapp/group-policy", () => ({ whiteLabelAgencyId: jest.fn() }));

import { OutboundBlockedError, shouldStartBackgroundJobs } from "@/lib/platform/outbound";

const ENV = { ...process.env };
const fetchMock = jest.fn();
beforeEach(() => {
  process.env = {
    ...ENV,
    OUTBOUND_MODE: "off",
    GMAIL_CLIENT_ID: "id",
    GMAIL_CLIENT_SECRET: "secret",
    GMAIL_REFRESH_TOKEN: "refresh",
    CLAUDE_SIDECAR_URL: "https://sidecar.test",
    CLAUDE_SIDECAR_TOKEN: "tok",
    MAGNET_DATABASE_URL: "postgresql://r:p@host:5432/magnet",
    MAGNET_DATABASE_URL_WRITE: "postgresql://w:p@host:5432/magnet",
  };
  jest.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterAll(() => {
  process.env = ENV;
});

it("sending a client invoice creates no Stripe customer in off mode", async () => {
  const { sendClientInvoice } = await import("@/actions/stripe");
  await expect(
    sendClientInvoice("ca1", [{ description: "SEO", amountCents: 10000, quantity: 1 }] as never),
  ).rejects.toBeInstanceOf(OutboundBlockedError);
  expect(stripeMock.customers.create).not.toHaveBeenCalled();
  expect(prismaMock.clientAccount.update).not.toHaveBeenCalled();
});

it("LSA portal status push resolves to a failure result (never throws) when blocked", async () => {
  const { pushLeadStatusToPortal } = await import("@/lib/lsa/portal-sync");
  const r = await pushLeadStatusToPortal({ lsaCustomerId: "1", googleLeadId: "9", action: "BOOKED" as never, session: "s" });
  expect(r.ok).toBe(false);
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([
  ["photos ensureChildFolder", async () => (await import("@/lib/photos/drive")).ensureChildFolder("parent", "Optimized", null)],
  ["photos uploadJpeg", async () => (await import("@/lib/photos/drive")).uploadJpeg(Buffer.from("x"), "a.jpg", "parent", null)],
  ["blog video ensureFolder", async () => (await import("@/lib/blog/video/drive")).ensureFolder("parent", "Media", null)],
  ["blog video uploadReplace", async () => (await import("@/lib/blog/video/drive")).uploadReplace("parent", "a.mp4", "video/mp4", Buffer.from("x"), null)],
  ["video editor ensureOutputFolder", async () => (await import("@/lib/video-editor/sources")).ensureOutputFolder("Project", null)],
])("%s is refused before Drive is touched", async (_n, call) => {
  await expect(call()).rejects.toBeInstanceOf(OutboundBlockedError);
  expect(driveCreate).not.toHaveBeenCalled();
  expect(driveList).not.toHaveBeenCalled();
  expect(drivePermCreate).not.toHaveBeenCalled();
});

it.each(["off", "test"])("writes to the live magnet analytics DB are refused in %s mode", async (mode) => {
  process.env.OUTBOUND_MODE = mode;
  process.env.OUTBOUND_TEST_ALLOWLIST = "";
  const { magnetExecute } = await import("@/lib/magnet/db");
  await expect(magnetExecute("UPDATE clients SET name = $1", ["x"])).rejects.toBeInstanceOf(OutboundBlockedError);
  expect(poolQuery).not.toHaveBeenCalled();
});

it("test mode does not start schedulers or workers (they would run for every real client)", () => {
  process.env.OUTBOUND_MODE = "test";
  expect(shouldStartBackgroundJobs()).toBe(false);
  process.env.OUTBOUND_MODE = "live";
  expect(shouldStartBackgroundJobs()).toBe(true);
});

it("the WhatsApp 'task created' confirmation is not sent in off mode", async () => {
  const { sendTaskConfirmation } = await import("@/lib/whatsapp/message-handler");
  const sock = { sendMessage: jest.fn(async () => undefined) };
  await sendTaskConfirmation(sock as never, "120363@g.us", "✅ Task created");
  expect(sock.sendMessage).not.toHaveBeenCalled();
});

it.each([
  "postgresql://u:p@host:5432/platform_dev?host=other-host",
  "postgresql://u:p@host:5432/platform_dev?database=magnetos",
  "postgresql://u:p@host:5432/platform_dev?dbname=magnetos",
])("the database guard refuses a URL whose query string redirects it: %s", async (url) => {
  const { assertPlatformDatabase } = await import("@/lib/platform/db-guard");
  expect(() => assertPlatformDatabase(url)).toThrow("Refusing to start");
});
