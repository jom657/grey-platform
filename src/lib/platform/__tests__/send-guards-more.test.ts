// Second batch of send guards (inventory 2026-11-28): with OUTBOUND_MODE=off
// each write path is refused before any network call.
const driveCreate = jest.fn();
const driveDelete = jest.fn();
const driveGet = jest.fn();
const drivePermCreate = jest.fn();
const driveList = jest.fn(async () => ({ data: { files: [] } }));
const gmailSend = jest.fn();
jest.mock("googleapis", () => {
  const drive = {
    files: { create: driveCreate, delete: driveDelete, get: driveGet, list: driveList, update: jest.fn(), copy: jest.fn() },
    permissions: { create: drivePermCreate },
  };
  return {
    google: {
      auth: { OAuth2: jest.fn(() => ({ setCredentials: jest.fn(), getAccessToken: jest.fn(async () => ({ token: "t" })) })) },
      drive: jest.fn(() => drive),
      gmail: jest.fn(() => ({ users: { messages: { send: gmailSend } } })),
    },
  };
});

// No test here may reach a database: every guard runs before the first query.
const prismaMock = {
  project: { findUnique: jest.fn(async () => ({ id: "p", name: "P", googleDriveFolderId: "folder-1" })) },
  emailReply: { findUnique: jest.fn(async () => ({ id: "r1", status: "READY" })) },
};
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: prismaMock, prisma: prismaMock }));

import { OutboundBlockedError } from "@/lib/platform/outbound";

const ENV = { ...process.env };
const fetchMock = jest.fn();
beforeEach(() => {
  process.env = {
    ...ENV,
    OUTBOUND_MODE: "off",
    GMAIL_CLIENT_ID: "id",
    GMAIL_CLIENT_SECRET: "secret",
    GMAIL_REFRESH_TOKEN: "refresh",
    N8N_SHEETS_WEBHOOK_BASE: "https://n8n.test",
    CLAUDE_SIDECAR_URL: "https://sidecar.test",
    CLAUDE_SIDECAR_TOKEN: "tok",
    PLATFORM_META_APP_SECRET: "s",
  };
  jest.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterAll(() => {
  process.env = ENV;
});

const refused = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(OutboundBlockedError);

describe("hard refusals", () => {
  it("email reply", async () => {
    const { sendEmailReply } = await import("@/lib/email-replies/send");
    await refused(sendEmailReply("r1", { to: ["client@realbusiness.com"], cc: [], subject: "s", body: "b" }, "u1"));
    expect(gmailSend).not.toHaveBeenCalled();
  });

  it("meta graph POST and DELETE, but not GET", async () => {
    const { graphFetch } = await import("@/lib/meta/graph");
    await refused(graphFetch("/123/feed", { token: "t", method: "POST" }));
    await refused(graphFetch("/123_456", { token: "t", method: "DELETE" }));
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id: "1" }), { status: 200 }));
    await expect(graphFetch("/me", { token: "t" })).resolves.toEqual({ id: "1" });
  });

  it("social OAuth publish (LinkedIn, Pinterest, X, WordPress.com, Blogger, Tumblr)", async () => {
    const { socialOAuthConnector } = await import("@/lib/blog/channels/social-oauth");
    await refused(
      socialOAuthConnector("LINKEDIN" as never).publish({ clientAccountId: "c1", text: "t", link: "https://x.test" } as never),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("wordpress writes", async () => {
    const wp = await import("@/lib/wordpress/client");
    const creds = { siteUrl: "https://client.test", username: "u", appPassword: "p" } as never;
    await refused(wp.wpCreatePost(creds, { title: "t", content: "c", status: "publish" } as never));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("highlevel sendMessage and createAppointment", async () => {
    const conv = await import("@/lib/crm/conversations");
    await refused(conv.sendMessage({ locationId: "l", conversationId: "c", contactId: "k", channel: "SMS" as never, body: "b" }));
    const cal = await import("@/lib/crm/calendars");
    await refused(cal.createAppointment({ locationId: "l", calendarId: "cal", contactId: "k", startTime: "2026-12-01T10:00:00Z" } as never));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("LSA lead reply, rating and portal status", async () => {
    const ads = await import("@/lib/lsa/ads-api");
    await refused(ads.appendLeadConversation("123", "customers/123/localServicesLeads/9", "hi"));
    await refused(ads.provideLeadFeedback("123", "customers/123/localServicesLeads/9", "SATISFIED" as never));
    const portal = await import("@/lib/lsa/portal-sync");
    // Portal sync never throws (its callers rely on a result to mark the row FAILED).
    const r = await portal.pushLeadStatusToPortal({ lsaCustomerId: "123", googleLeadId: "9", action: "BOOKED" as never, session: "s" });
    expect(r.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("youtube upload", async () => {
    const { uploadBlogVideo } = await import("@/lib/youtube/upload");
    await refused(uploadBlogVideo("post1", "u1"));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("vault writes", async () => {
    const vault = await import("@/lib/vault/bridge");
    await refused(vault.ensureCollection("Client A"));
    await refused(vault.createLogin({ collectionName: "Client A", name: "GBP", username: "u", password: "p" } as never, "error"));
    await refused(vault.updateLogin("item1", { collectionName: "Client A" }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stripe invoice", async () => {
    const { sendStripeInvoice } = await import("@/lib/stripe/invoice");
    const stripe = {
      invoices: { create: jest.fn(), finalizeInvoice: jest.fn(), sendInvoice: jest.fn() },
      invoiceItems: { create: jest.fn() },
    };
    await refused(sendStripeInvoice({ stripe: stripe as never, customerId: "cus_1", lineItems: [], daysUntilDue: 7, idempotencyKey: "k" }));
    expect(stripe.invoices.create).not.toHaveBeenCalled();
    expect(stripe.invoiceItems.create).not.toHaveBeenCalled();
  });

  it("video editor resumable upload to Drive", async () => {
    const { createResumableUpload } = await import("@/lib/video-editor/drive-upload");
    await refused(createResumableUpload("parent", "a.mp4", "video/mp4", 10, null));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("drive folder tree copy", async () => {
    const gd = await import("@/lib/google-drive");
    const { google } = await import("googleapis");
    await refused(gd.copyFolderTreeWith(google.drive({ version: "v3" }) as never, "src", "dest"));
    expect(driveGet).not.toHaveBeenCalled();
    expect(driveCreate).not.toHaveBeenCalled();
  });

  it("AI image Drive folder and upload", async () => {
    const s = await import("@/lib/agents/image-gen/drive-storage");
    await refused(s.ensureProjectAiImagesFolder("p1"));
    await refused(s.uploadGeneratedImageToDrive({ projectId: "p1", bytes: Buffer.from("x"), mimeType: "image/png", filename: "a.png" }));
    expect(driveCreate).not.toHaveBeenCalled();
  });
});

describe("soft refusals (fire-and-forget helpers behave as if Drive were not configured)", () => {
  it("uploadFileToDrive", async () => {
    const { uploadFileToDrive } = await import("@/lib/google-drive");
    const r = await uploadFileToDrive("folder", { buffer: Buffer.from("x"), originalName: "a.txt", mimeType: "text/plain" });
    expect(r.success).toBe(false);
    expect(driveCreate).not.toHaveBeenCalled();
  });

  it("ensureChildFolder", async () => {
    const { ensureChildFolder } = await import("@/lib/google-drive");
    await expect(ensureChildFolder("parent", "Client A")).resolves.toBeNull();
    expect(driveCreate).not.toHaveBeenCalled();
    expect(driveList).not.toHaveBeenCalled();
  });

  it("deleteFileFromDrive", async () => {
    const { deleteFileFromDrive } = await import("@/lib/google-drive");
    expect((await deleteFileFromDrive("f1")).success).toBe(false);
    expect(driveDelete).not.toHaveBeenCalled();
  });

  it("forum-mention sheet mirror", async () => {
    const { mirrorToSheet } = await import("@/lib/forum-mentions/sheet-mirror");
    await expect(mirrorToSheet("c1", {} as never)).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("whatsapp media archive to Drive", async () => {
    const { archiveWhatsappMediaToDrive } = await import("@/lib/whatsapp/drive-archive");
    await expect(
      archiveWhatsappMediaToDrive({ messageId: "m", whapiUrl: "https://w.test/a", mimeType: "image/png", filename: "a.png", projectId: "p" }),
    ).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(driveCreate).not.toHaveBeenCalled();
  });

  it("LSA call recording upload", async () => {
    const { uploadCallRecording } = await import("@/lib/lsa/recordings-drive");
    await expect(uploadCallRecording("folder", "m1", Buffer.from("x"), "123")).resolves.toBeNull();
    expect(driveCreate).not.toHaveBeenCalled();
  });

  it("blog Drive folders without the agent-deliverable reason stay refused with AGENTS=on", async () => {
    process.env.AGENTS = "on";
    const { ensureFolder, uploadReplace } = await import("@/lib/blog/video/drive");
    await refused(ensureFolder("folder-1", "Blogs", { clientAccountId: "c1" }));
    await refused(uploadReplace("folder-1", "a.html", "text/html", Buffer.from("x"), { clientAccountId: "c1" }));
    expect(driveList).not.toHaveBeenCalled();
    expect(driveCreate).not.toHaveBeenCalled();
  });

  it("GBP post image picker never makes a Drive file public", async () => {
    const { pickPostImage } = await import("@/lib/gbp/media");
    await expect(pickPostImage({ postDriveFolderId: "folder" } as never)).resolves.toBeNull();
    expect(drivePermCreate).not.toHaveBeenCalled();
    expect(driveList).not.toHaveBeenCalled();
  });
});
