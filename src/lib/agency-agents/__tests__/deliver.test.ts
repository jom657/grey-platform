// Agent deliverables to Drive and WordPress, and proposal decisions (Plan 5, Task 6). Drive, WordPress
// and the task helpers are mocked; the outbound guard is the real one, called by the mocks the way
// the real helpers call it.
import { assertOutboundAllowed, type OutboundOpts } from "@/lib/platform/outbound";

type Row = Record<string, unknown>;

// A tiny tenant store: agency A owns client c1 and its work; agency B owns nothing.
const store: { deliverables: Row[]; proposals: Row[]; files: Row[]; clients: Row[] } = {
  deliverables: [],
  proposals: [],
  files: [],
  clients: [],
};
const owned = (agencyId: string, clientAccountId: unknown) => agencyId === "A" && clientAccountId === "c1";
const matches = (r: Row, where: Row) =>
  Object.entries(where).every(([k, v]) => (v && typeof v === "object" && "in" in (v as Row) ? ((v as { in: unknown[] }).in).includes(r[k]) : r[k] === v));

const tenantDb = jest.fn((agencyId: string) => ({
  agentDeliverable: {
    findFirst: jest.fn(async (a: { where: Row }) => store.deliverables.find((r) => owned(agencyId, r.clientAccountId) && matches(r, a.where)) ?? null),
    updateMany: jest.fn(async (a: { where: Row; data: Row }) => {
      const hits = store.deliverables.filter((r) => owned(agencyId, r.clientAccountId) && matches(r, a.where));
      hits.forEach((r) => Object.assign(r, a.data));
      return { count: hits.length };
    }),
  },
  agentFile: {
    findMany: jest.fn(async (a: { where: Row }) => (agencyId === "A" ? store.files.filter((r) => matches(r, a.where)) : [])),
  },
  agentProposal: {
    findFirst: jest.fn(async (a: { where: Row }) => store.proposals.find((r) => owned(agencyId, r.clientAccountId) && matches(r, a.where)) ?? null),
    updateMany: jest.fn(async (a: { where: Row; data: Row }) => {
      const hits = store.proposals.filter((r) => owned(agencyId, r.clientAccountId) && matches(r, a.where));
      hits.forEach((r) => Object.assign(r, a.data));
      return { count: hits.length };
    }),
  },
  clientAccount: {
    findFirst: jest.fn(async (a: { where: Row }) => store.clients.find((r) => owned(agencyId, r.id) && matches(r, a.where)) ?? null),
    updateMany: jest.fn(async (a: { where: Row; data: Row }) => {
      const hits = store.clients.filter((r) => owned(agencyId, r.id) && matches(r, a.where));
      hits.forEach((r) => Object.assign(r, a.data));
      return { count: hits.length };
    }),
  },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));

const blogConfig = jest.fn();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { blogAutomationConfig: { findUnique: (...a: unknown[]) => blogConfig(...a) } } }));
jest.mock("@/lib/blog/config", () => ({
  getBlogWpCreds: (c: { wpSiteUrl?: string; wpUsername?: string; wpAppPasswordEnc?: string | null }) =>
    c.wpSiteUrl && c.wpUsername && c.wpAppPasswordEnc ? { siteUrl: c.wpSiteUrl, username: c.wpUsername, appPassword: "pw" } : null,
}));

const clientDriveRoot = jest.fn();
const ensureFolder = jest.fn(async (parentId: string, name: string, _owner: unknown, _prefix?: boolean, opts?: OutboundOpts) => {
  assertOutboundAllowed("drive", parentId, opts);
  return `${parentId}/${name}`;
});
const uploadReplace = jest.fn(
  async (parentId: string, name: string, _mime: string, _buf: Buffer, _owner: unknown, opts: { convertTo?: string; reason?: "agent-deliverable" } = {}) => {
    assertOutboundAllowed("drive", parentId, { reason: opts.reason });
    return { id: `id:${name}`, url: `https://drive.test/${name}` };
  },
);
jest.mock("@/lib/blog/video/drive", () => ({
  GOOGLE_DOC: "application/vnd.google-apps.document",
  clientDriveRoot: (...a: unknown[]) => clientDriveRoot(...a),
  ensureFolder: (...a: Parameters<typeof ensureFolder>) => ensureFolder(...a),
  uploadReplace: (...a: Parameters<typeof uploadReplace>) => uploadReplace(...a),
}));
jest.mock("@/lib/blog/drive-delivery", () => ({
  NO_DRIVE_FOLDER_MESSAGE: "This client has no Drive folder yet. Create it on the client's page first.",
  plainDriveError: () => "Saving to Drive failed. Try again; if it keeps failing, reconnect the client's Drive.",
}));

const wpCreateDraft = jest.fn(async (creds: { siteUrl: string }, input: { type: string }) => {
  assertOutboundAllowed("wordpress", creds.siteUrl);
  return { id: 77, editUrl: `${creds.siteUrl}/wp-admin/post.php?post=77&action=edit`, type: input.type };
});
jest.mock("@/lib/wordpress/client", () => ({ wpCreateDraft: (...a: Parameters<typeof wpCreateDraft>) => wpCreateDraft(...a) }));

const agencyHasTasks = jest.fn();
jest.mock("@/lib/agency-tasks/feature", () => ({ agencyHasTasks: (id: string) => agencyHasTasks(id) }));
const createAgencyTask = jest.fn(async () => ({ id: "task1" }));
const updateAgencyTask = jest.fn(async () => undefined);
jest.mock("@/lib/agency-tasks/tasks", () => ({
  AgencyTaskInputError: class AgencyTaskInputError extends Error {},
  createAgencyTask: (...a: unknown[]) => (createAgencyTask as jest.Mock)(...a),
  updateAgencyTask: (...a: unknown[]) => (updateAgencyTask as jest.Mock)(...a),
}));
jest.mock("@/lib/agency-tasks/board", () => ({ AgencyTaskNotFound: class AgencyTaskNotFound extends Error {} }));
jest.mock("@/lib/auth", () => ({ agencyUserName: jest.fn(async () => "Sam Staff") }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import { acceptProposal, deliverableFolderName, dismissProposal, saveDeliverableToDrive, sendDeliverableToWordPress } from "../deliver";

const ENV = { ...process.env };
const created = new Date("2026-12-09T15:00:00Z");

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...ENV, OUTBOUND_MODE: "off" };
  delete process.env.AGENTS;
  delete process.env.OUTBOUND_TEST_ALLOWLIST;
  store.deliverables = [
    {
      id: "d1",
      clientAccountId: "c1",
      chatId: "chat1",
      agentKey: "content",
      kind: "BLOG_POST",
      title: "Roof repair / costs",
      body: "# Hello\n\nSome **text**.",
      files: ["chart.png", "missing.csv"],
      messageId: "m1",
      driveFileId: null,
      wordpressPostId: null,
      createdAt: created,
    },
    { id: "d2", clientAccountId: "c1", chatId: "chat1", agentKey: "seo", kind: "AUDIT", title: "Audit", body: "x", files: [], messageId: null, wordpressPostId: null, createdAt: created },
  ];
  store.files = [
    { chatId: "chat1", messageId: "m1", name: "chart.png", mimeType: "image/png", data: Buffer.from("png") },
    { chatId: "chat1", messageId: "m1", name: "other.txt", mimeType: "text/plain", data: Buffer.from("not listed") },
  ];
  store.proposals = [
    { id: "p1", clientAccountId: "c1", kind: "BRAIN_UPDATE", status: "PENDING", payload: { section: "voiceTone", mode: "append", text: "Friendly, no jargon.", reason: "r" } },
    { id: "p2", clientAccountId: "c1", kind: "TASK", status: "PENDING", payload: { title: "Fix title tags", description: "On the home page", dueDate: "2026-12-20" } },
    { id: "p3", clientAccountId: "c1", kind: "BRAIN_UPDATE", status: "PENDING", payload: { section: "serviceAreas", mode: "append", text: "Plano\nAustin", reason: "r" } },
  ];
  store.clients = [
    {
      id: "c1",
      aiContext: null,
      brain: {
        version: 2,
        core: { businessSnapshot: "Roofing in Dallas.", voiceTone: "Warm." },
        extended: { competitors: "Acme Roofing" },
        serviceAreas: ["Dallas"],
        credentials: "secret stays",
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
    },
  ];
  clientDriveRoot.mockResolvedValue("root");
  blogConfig.mockResolvedValue({ wpSiteUrl: "https://client.test", wpUsername: "u", wpAppPasswordEnc: "enc" });
  agencyHasTasks.mockResolvedValue(true);
});
afterAll(() => {
  process.env = ENV;
});

describe("deliverableFolderName", () => {
  it("is the UTC date and the title, slashes replaced, title cut to 80 characters", () => {
    expect(deliverableFolderName("Roof repair / costs \\ 2027", created)).toBe("2026-12-09 Roof repair - costs - 2027");
    expect(deliverableFolderName("x".repeat(120), created)).toBe(`2026-12-09 ${"x".repeat(80)}`);
  });
});

describe("saveDeliverableToDrive", () => {
  it("under off with AGENTS=on saves the Doc and the stored files with reason agent-deliverable, and stores driveFileId", async () => {
    process.env.AGENTS = "on";
    const r = await saveDeliverableToDrive("A", "d1");
    expect(r).toEqual({ ok: true, url: "https://drive.test/Roof repair / costs" });
    expect(ensureFolder.mock.calls.map((c) => [c[0], c[1], c[4]])).toEqual([
      ["root", "AI agents", { reason: "agent-deliverable" }],
      ["root/AI agents", "Content", { reason: "agent-deliverable" }],
      ["root/AI agents/Content", "2026-12-09 Roof repair - costs", { reason: "agent-deliverable" }],
    ]);
    const folder = "root/AI agents/Content/2026-12-09 Roof repair - costs";
    const [docCall, fileCall, ...rest] = uploadReplace.mock.calls;
    expect(rest).toEqual([]);
    expect(docCall[0]).toBe(folder);
    expect(docCall[1]).toBe("Roof repair / costs");
    expect(docCall[2]).toBe("text/html");
    expect(docCall[3].toString("utf8")).toContain("<h1>Hello</h1>");
    expect(docCall[4]).toEqual({ clientAccountId: "c1" });
    expect(docCall[5]).toEqual({ convertTo: "application/vnd.google-apps.document", reason: "agent-deliverable" });
    // Only the stored file the deliverable names (missing.csv has no stored file, other.txt isn't named).
    expect([fileCall[0], fileCall[1], fileCall[2], fileCall[3].toString(), fileCall[5]]).toEqual([
      folder,
      "chart.png",
      "image/png",
      "png",
      { reason: "agent-deliverable" },
    ]);
    expect(store.deliverables[0].driveFileId).toBe("id:Roof repair / costs");
  });

  it("under off without AGENTS says Drive saving is off and stores nothing", async () => {
    const r = await saveDeliverableToDrive("A", "d1");
    expect(r).toEqual({ ok: false, error: "Saving to Drive is off right now." });
    expect(uploadReplace).not.toHaveBeenCalled();
    expect(store.deliverables[0].driveFileId).toBeNull();
  });

  it("a client with no Drive folder gets the folder message", async () => {
    process.env.AGENTS = "on";
    clientDriveRoot.mockResolvedValue(null);
    expect(await saveDeliverableToDrive("A", "d1")).toEqual({
      ok: false,
      error: "This client has no Drive folder yet. Create it on the client's page first.",
    });
  });

  it("a Drive failure gives the plain Drive message, never the raw error", async () => {
    process.env.AGENTS = "on";
    uploadReplace.mockRejectedValueOnce(new Error("invalid_grant at /srv/app/token.ts"));
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    const r = await saveDeliverableToDrive("A", "d1");
    expect(r).toEqual({ ok: false, error: "Saving to Drive failed. Try again; if it keeps failing, reconnect the client's Drive." });
    err.mockRestore();
  });

  it("another agency's deliverable is not found", async () => {
    process.env.AGENTS = "on";
    expect(await saveDeliverableToDrive("B", "d1")).toEqual({ ok: false, error: "Not found." });
    expect(ensureFolder).not.toHaveBeenCalled();
  });
});

describe("sendDeliverableToWordPress", () => {
  it("under off says WordPress sending is off, even with AGENTS=on", async () => {
    process.env.AGENTS = "on";
    expect(await sendDeliverableToWordPress("A", "d1")).toEqual({ ok: false, error: "Sending to WordPress is off right now." });
    expect(store.deliverables[0].wordpressPostId).toBeNull();
  });

  it("under test only an allowlisted site gets the draft", async () => {
    process.env.OUTBOUND_MODE = "test";
    process.env.OUTBOUND_TEST_ALLOWLIST = "https://other.test";
    expect(await sendDeliverableToWordPress("A", "d1")).toEqual({ ok: false, error: "Sending to WordPress is off right now." });
    process.env.OUTBOUND_TEST_ALLOWLIST = "https://client.test";
    expect(await sendDeliverableToWordPress("A", "d1")).toEqual({ ok: true, url: "https://client.test/wp-admin/post.php?post=77&action=edit" });
  });

  it("in live sends a sanitized post draft and stores the post id", async () => {
    process.env.OUTBOUND_MODE = "live";
    store.deliverables[0].body = "Hi <script>alert(1)</script> **there**";
    const r = await sendDeliverableToWordPress("A", "d1");
    expect(r).toEqual({ ok: true, url: "https://client.test/wp-admin/post.php?post=77&action=edit" });
    const [creds, input] = wpCreateDraft.mock.calls[0] as unknown as [{ siteUrl: string }, { type: string; title: string; html: string }];
    expect(creds.siteUrl).toBe("https://client.test");
    expect(input.type).toBe("post");
    expect(input.title).toBe("Roof repair / costs");
    expect(input.html).toContain("<strong>there</strong>");
    expect(input.html).not.toContain("<script");
    expect(store.deliverables[0].wordpressPostId).toBe("77");
  });

  it("a draft without a numeric id fails with the WordPress message and stores no post id", async () => {
    process.env.OUTBOUND_MODE = "live";
    jest.spyOn(console, "error").mockImplementation(() => {});
    wpCreateDraft.mockResolvedValueOnce({ id: undefined as unknown as number, editUrl: "x", type: "post" });
    const r = await sendDeliverableToWordPress("A", "d1");
    expect(r).toEqual({ ok: false, error: "Sending to WordPress failed. Check the WordPress login in Blog settings and try again." });
    expect(store.deliverables[0].wordpressPostId).toBeNull();
  });

  it("a PAGE goes as a page", async () => {
    process.env.OUTBOUND_MODE = "live";
    store.deliverables[0].kind = "PAGE";
    await sendDeliverableToWordPress("A", "d1");
    expect((wpCreateDraft.mock.calls[0] as unknown as [unknown, { type: string }])[1].type).toBe("page");
  });

  it("without a WordPress login points to Blog settings", async () => {
    process.env.OUTBOUND_MODE = "live";
    blogConfig.mockResolvedValue(null);
    expect(await sendDeliverableToWordPress("A", "d1")).toEqual({ ok: false, error: "Add the WordPress login in Blog settings." });
    blogConfig.mockResolvedValue({ wpSiteUrl: "https://client.test", wpUsername: "u", wpAppPasswordEnc: null });
    expect(await sendDeliverableToWordPress("A", "d1")).toEqual({ ok: false, error: "Add the WordPress login in Blog settings." });
    expect(wpCreateDraft).not.toHaveBeenCalled();
  });

  it("an AUDIT can't go to WordPress", async () => {
    process.env.OUTBOUND_MODE = "live";
    expect(await sendDeliverableToWordPress("A", "d2")).toEqual({ ok: false, error: "Only blog posts and pages can go to WordPress." });
    expect(blogConfig).not.toHaveBeenCalled();
    expect(wpCreateDraft).not.toHaveBeenCalled();
  });

  it("another agency's deliverable is not found, before any login is read", async () => {
    process.env.OUTBOUND_MODE = "live";
    expect(await sendDeliverableToWordPress("B", "d1")).toEqual({ ok: false, error: "Not found." });
    expect(blogConfig).not.toHaveBeenCalled();
  });
});

describe("acceptProposal / dismissProposal", () => {
  it("a BRAIN_UPDATE appends to its section, keeps the other sections and credentials, and is stamped", async () => {
    expect(await acceptProposal("A", "p1", "u1")).toEqual({ ok: true });
    const brain = store.clients[0].brain as {
      core: Record<string, string>;
      extended: Record<string, string>;
      credentials: string;
      updatedAt: string;
      sectionMeta: Record<string, { by: string; source: string }>;
    };
    expect(brain.core.voiceTone).toBe("Warm.\n\nFriendly, no jargon.");
    expect(brain.core.businessSnapshot).toBe("Roofing in Dallas.");
    expect(brain.extended.competitors).toBe("Acme Roofing");
    expect(brain.credentials).toBe("secret stays");
    expect(brain.updatedAt).not.toBe("2026-12-01T00:00:00.000Z");
    expect(brain.sectionMeta.voiceTone).toMatchObject({ by: "Sam Staff", source: "agent" });
    expect(brain.sectionMeta.businessSnapshot).toBeUndefined();
    expect(store.clients[0].aiContext).toContain("Friendly, no jargon.");
    expect(store.proposals[0]).toMatchObject({ status: "ACCEPTED", decidedById: "u1" });
    expect(store.proposals[0].decidedAt).toBeInstanceOf(Date);
  });

  it("a list BRAIN_UPDATE adds its lines to the list", async () => {
    expect(await acceptProposal("A", "p3", "u1")).toEqual({ ok: true });
    expect((store.clients[0].brain as { serviceAreas: string[] }).serviceAreas).toEqual(["Dallas", "Plano", "Austin"]);
  });

  it("accepting twice gives Already decided., and a decided proposal can't be dismissed", async () => {
    expect(await acceptProposal("A", "p1", "u1")).toEqual({ ok: true });
    expect(await acceptProposal("A", "p1", "u2")).toEqual({ ok: false, error: "Already decided." });
    expect(await dismissProposal("A", "p1", "u2")).toEqual({ ok: false, error: "Already decided." });
    expect(store.proposals[0]).toMatchObject({ status: "ACCEPTED", decidedById: "u1" });
    expect((store.clients[0].brain as { core: { voiceTone: string } }).core.voiceTone).toBe("Warm.\n\nFriendly, no jargon.");
  });

  it("a TASK creates the task in the client's project with its description and due date", async () => {
    expect(await acceptProposal("A", "p2", "u1")).toEqual({ ok: true });
    expect(createAgencyTask).toHaveBeenCalledWith("A", "c1", "virtual:0", { title: "Fix title tags" }, "u1");
    expect(updateAgencyTask).toHaveBeenCalledWith(
      "A",
      "task1",
      { description: "On the home page", dueDate: new Date("2026-12-20T00:00:00Z") },
      "u1",
    );
    expect(store.proposals[1]).toMatchObject({ status: "ACCEPTED", decidedById: "u1" });
  });

  it("a TASK without tool:tasks is refused and stays pending", async () => {
    agencyHasTasks.mockResolvedValue(false);
    expect(await acceptProposal("A", "p2", "u1")).toEqual({ ok: false, error: "Tasks are off for this agency." });
    expect(createAgencyTask).not.toHaveBeenCalled();
    expect(store.proposals[1].status).toBe("PENDING");
  });

  it("a failed apply leaves the proposal pending", async () => {
    createAgencyTask.mockRejectedValueOnce(new Error("db down"));
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await acceptProposal("A", "p2", "u1")).toEqual({ ok: false, error: "That suggestion couldn't be applied. Try again." });
    expect(store.proposals[1]).toMatchObject({ status: "PENDING", decidedById: null, decidedAt: null });
    err.mockRestore();
  });

  it("dismiss sets DISMISSED with who and when, and changes nothing else", async () => {
    expect(await dismissProposal("A", "p1", "u1")).toEqual({ ok: true });
    expect(store.proposals[0]).toMatchObject({ status: "DISMISSED", decidedById: "u1" });
    expect((store.clients[0].brain as { core: { voiceTone: string } }).core.voiceTone).toBe("Warm.");
  });

  it("another agency's proposal is not found", async () => {
    expect(await acceptProposal("B", "p1", "u9")).toEqual({ ok: false, error: "Not found." });
    expect(await dismissProposal("B", "p1", "u9")).toEqual({ ok: false, error: "Not found." });
    expect(store.proposals[0].status).toBe("PENDING");
  });
});
