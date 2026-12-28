// Agent deliverables to Drive and WordPress, and proposal decisions (Plan 5, Task 6). Drive, WordPress
// and the task helpers are mocked; the outbound guard is the real one, called by the mocks the way
// the real helpers call it.
import crypto from "node:crypto";
import { PassThrough, type Readable } from "node:stream";
import { assertOutboundAllowed, type OutboundOpts } from "@/lib/platform/outbound";

type Row = Record<string, unknown>;

// A tiny tenant store: agency A owns client c1 and its work; agency B owns nothing.
const store: { deliverables: Row[]; proposals: Row[]; files: Row[]; clients: Row[]; messages: Row[] } = {
  deliverables: [],
  proposals: [],
  files: [],
  clients: [],
  messages: [],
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
    findFirst: jest.fn(async (a: { where: Row }) => (agencyId === "A" ? (store.files.find((r) => matches(r, a.where)) ?? null) : null)),
  },
  // A message's agency is its chat's (agency-level chats have no client).
  agentChatMessage: {
    findFirst: jest.fn(async (a: { where: Row }) => {
      const m = store.messages.find((r) => r.agencyId === agencyId && matches(r, a.where));
      return m ? { ...m, chat: { clientAccountId: m.clientAccountId, agentKey: m.agentKey } } : null;
    }),
    updateMany: jest.fn(async (a: { where: Row; data: Row }) => {
      const hits = store.messages.filter((r) => r.agencyId === agencyId && matches(r, a.where));
      hits.forEach((r) => Object.assign(r, a.data));
      return { count: hits.length };
    }),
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
// Reads the whole stream, as Drive does, before answering.
const uploadStream = jest.fn(async (parentId: string, name: string, _mime: string, body: Readable, _owner: unknown, opts: OutboundOpts & { fileId?: string } = {}) => {
  assertOutboundAllowed("drive", parentId, { reason: opts.reason });
  for await (const chunk of body) void chunk;
  return { id: `id:${name}`, url: `https://drive.google.com/file/d/id:${name}/view` };
});
type UploadOpts = OutboundOpts & { fileId?: string; signal?: AbortSignal };
/**
 * Consumes the body the way googleapis does (body.pipe(...).pipe(...)): a source error or destroy is
 * never seen, so only the request signal ends it. On abort it rejects, or with "commits" resolves
 * anyway (Drive made a file before the abort landed).
 */
function googleLikeUpload(onAbort: "rejects" | "commits") {
  return async (parentId: string, name: string, _mime: string, body: Readable, _owner: unknown, opts: UploadOpts = {}) => {
    assertOutboundAllowed("drive", parentId, { reason: opts.reason });
    const sink = new PassThrough();
    sink.resume();
    body.pipe(new PassThrough()).pipe(sink);
    await new Promise<void>((resolve, reject) => {
      sink.on("end", () => resolve());
      const stop = () => (onAbort === "rejects" ? reject(new DOMException("This operation was aborted", "AbortError")) : resolve());
      if (opts.signal?.aborted) stop();
      else opts.signal?.addEventListener("abort", stop, { once: true });
    });
    return { id: `id:${name}`, url: `https://drive.google.com/file/d/id:${name}/view` };
  };
}
const trashFile = jest.fn(async (fileId: string, _owner: unknown, opts?: OutboundOpts) => {
  assertOutboundAllowed("drive", fileId, opts);
});
jest.mock("@/lib/blog/video/drive", () => ({
  GOOGLE_DOC: "application/vnd.google-apps.document",
  clientDriveRoot: (...a: unknown[]) => clientDriveRoot(...a),
  ensureFolder: (...a: Parameters<typeof ensureFolder>) => ensureFolder(...a),
  uploadReplace: (...a: Parameters<typeof uploadReplace>) => uploadReplace(...a),
  uploadStream: (...a: Parameters<typeof uploadStream>) => uploadStream(...a),
  trashFile: (...a: Parameters<typeof trashFile>) => trashFile(...a),
}));

const sidecarGet = jest.fn();
jest.mock("@/lib/agents/skills/sidecar-request", () => ({
  sidecarGet: (...a: unknown[]) => sidecarGet(...a),
  sidecarRefusal: (res: Response) => `Sidecar responded ${res.status}`,
}));
jest.mock("@/lib/blog/drive-delivery", () => ({
  NO_DRIVE_FOLDER_MESSAGE: "This client has no Drive folder yet. Create it on the client's page first.",
  plainDriveError: () => "Saving to Drive failed. Try again; if it keeps failing, reconnect the client's Drive.",
}));

const wpCreateDraft = jest.fn(async (creds: { siteUrl: string }, input: { type: string }) => {
  assertOutboundAllowed("wordpress", creds.siteUrl);
  return { id: 77, editUrl: `${creds.siteUrl}/wp-admin/post.php?post=77&action=edit`, type: input.type };
});
const wpUpdateDraft = jest.fn(async (creds: { siteUrl: string }, input: { id: string }) => {
  assertOutboundAllowed("wordpress", creds.siteUrl);
  return { id: Number(input.id), editUrl: `${creds.siteUrl}/wp-admin/post.php?post=${input.id}&action=edit` };
});
jest.mock("@/lib/wordpress/client", () => ({
  ...jest.requireActual("@/lib/wordpress/client"),
  wpCreateDraft: (...a: Parameters<typeof wpCreateDraft>) => wpCreateDraft(...a),
  wpUpdateDraft: (...a: Parameters<typeof wpUpdateDraft>) => wpUpdateDraft(...a),
}));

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

import {
  acceptProposal,
  deliverableFolderName,
  dismissProposal,
  saveDeliverableToDrive,
  saveLargeFileToDrive,
  saveRunFileToDrive,
  sendDeliverableToWordPress,
  createWordPressDraftFor,
  updateWordPressDraftFor,
  saveGoogleDocFor,
} from "../deliver";

const ENV = { ...process.env };
const created = new Date("2026-12-09T15:00:00Z");
const DAY_AGO = new Date(Date.now() - 24 * 3600_000);
const BYTES = "zip bytes of a large file";
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const fileResponse = (body: string, shaHeader = sha(BYTES)) =>
  new Response(body, { status: 200, headers: { "Content-Length": String(Buffer.byteLength(body)), "X-Sha256": shaHeader } });
const EXPIRED = "This file has expired. Ask the agent to make it again.";
const INCOMPLETE = "The file didn't arrive whole. Try again.";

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
  store.messages = [
    {
      id: "m1",
      chatId: "chat1",
      agencyId: "A",
      clientAccountId: "c1",
      agentKey: "content",
      finishedAt: DAY_AGO,
      createdAt: DAY_AGO,
      largeFiles: [{ name: "site.zip", size: BYTES.length, sha256: sha(BYTES) }],
    },
    { id: "m9", chatId: "chat9", agencyId: "A", clientAccountId: null, agentKey: "content", finishedAt: DAY_AGO, createdAt: DAY_AGO, largeFiles: [] },
  ];
  sidecarGet.mockImplementation(async () => fileResponse(BYTES));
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

it('assistant work saves to "AI agents/<date title>"; work from an old seo chat keeps "AI agents/SEO/<date title>"', async () => {
  process.env.AGENTS = "on";
  store.deliverables.push({ ...store.deliverables[1], id: "d3", agentKey: "assistant" });
  await saveDeliverableToDrive("A", "d3");
  await saveDeliverableToDrive("A", "d2");
  expect(uploadReplace.mock.calls.map((c) => c[0])).toEqual(["root/AI agents/2026-12-09 Audit", "root/AI agents/SEO/2026-12-09 Audit"]);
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

describe("createWordPressDraftFor and updateWordPressDraftFor", () => {
  it("sendDeliverableToWordPress still works through createWordPressDraftFor", async () => {
    process.env.OUTBOUND_MODE = "live";
    const direct = await createWordPressDraftFor("c1", { type: "post", title: "T", markdown: "Hi **there**" });
    expect(direct).toEqual({ ok: true, url: "https://client.test/wp-admin/post.php?post=77&action=edit", id: "77" });
    wpCreateDraft.mockClear();
    expect(await sendDeliverableToWordPress("A", "d1")).toEqual({ ok: true, url: "https://client.test/wp-admin/post.php?post=77&action=edit" });
    expect(wpCreateDraft).toHaveBeenCalledTimes(1);
    expect(store.deliverables[0].wordpressPostId).toBe("77");
  });

  it("create under off says WordPress is off and update changes nothing", async () => {
    expect(await createWordPressDraftFor("c1", { type: "post", title: "T", markdown: "x" })).toEqual({ ok: false, error: "Sending to WordPress is off right now." });
    expect(await updateWordPressDraftFor("c1", { id: "5", type: "post", title: "T" })).toEqual({ ok: false, error: "Sending to WordPress is off right now." });
  });

  it("update sends only what changed, and a published post gives the not-a-draft text", async () => {
    process.env.OUTBOUND_MODE = "live";
    const r = await updateWordPressDraftFor("c1", { id: "5", type: "page", markdown: "New **text**" });
    expect(r).toEqual({ ok: true, url: "https://client.test/wp-admin/post.php?post=5&action=edit" });
    const input = (wpUpdateDraft.mock.calls[0] as unknown as [unknown, Record<string, unknown>])[1];
    expect(input).toEqual({ type: "page", id: "5", html: expect.stringContaining("<strong>text</strong>") });
    const { WpNotDraftError } = jest.requireActual("@/lib/wordpress/client");
    wpUpdateDraft.mockRejectedValueOnce(new WpNotDraftError("publish"));
    expect(await updateWordPressDraftFor("c1", { id: "5", type: "post", title: "T" })).toEqual({
      ok: false,
      error: "Only drafts can be changed. This one isn't a draft any more.",
    });
  });

  it("without a login both point to Blog settings", async () => {
    process.env.OUTBOUND_MODE = "live";
    blogConfig.mockResolvedValue(null);
    expect(await updateWordPressDraftFor("c1", { id: "5", type: "post", title: "T" })).toEqual({ ok: false, error: "Add the WordPress login in Blog settings." });
  });
});

describe("saveGoogleDocFor", () => {
  it("saves a doc, replaces it in place with fileId, and says where when there is no Drive folder", async () => {
    process.env.OUTBOUND_MODE = "off";
    process.env.AGENTS = "on";
    clientDriveRoot.mockResolvedValue("root");
    const now = new Date("2026-12-10T10:00:00Z");
    const first = await saveGoogleDocFor("c1", "seo", { title: "Plan", markdown: "Hi" }, now);
    expect(first.ok).toBe(true);
    expect(ensureFolder).toHaveBeenCalledWith(expect.any(String), "2026-12-10 Plan", expect.anything(), false, { reason: "agent-deliverable" });
    await saveGoogleDocFor("c1", "seo", { title: "Plan", markdown: "Hi", folder: "Docs", fileId: "doc1" }, now);
    expect(ensureFolder).toHaveBeenCalledWith(expect.any(String), "Docs", expect.anything(), false, { reason: "agent-deliverable" });
    expect((uploadReplace.mock.calls.at(-1) as unknown[])[5]).toMatchObject({ convertTo: expect.any(String), fileId: "doc1", reason: "agent-deliverable" });
    clientDriveRoot.mockResolvedValue(null);
    expect(await saveGoogleDocFor("c1", "seo", { title: "Plan", markdown: "Hi" }, now)).toMatchObject({ ok: false });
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

  it("accepting an ACTION through acceptProposal is refused", async () => {
    store.proposals.push({ id: "p4", clientAccountId: "c1", kind: "ACTION", actionKind: "wp_draft", status: "PENDING", payload: { type: "post", title: "T", markdown: "M" } });
    expect(await acceptProposal("A", "p4", "u1")).toEqual({ ok: false, error: "Use Approve on the action card." });
    expect(await dismissProposal("A", "p4", "u1")).toEqual({ ok: false, error: "Use Approve on the action card." });
    expect(store.proposals[3]).toMatchObject({ status: "PENDING" });
    expect(store.proposals[3].decidedById).toBeUndefined();
  });

  it("another agency's proposal is not found", async () => {
    expect(await acceptProposal("B", "p1", "u9")).toEqual({ ok: false, error: "Not found." });
    expect(await dismissProposal("B", "p1", "u9")).toEqual({ ok: false, error: "Not found." });
    expect(store.proposals[0].status).toBe("PENDING");
  });
});

describe("saveLargeFileToDrive / saveRunFileToDrive", () => {
  const folder = `root/AI agents/Content/${DAY_AGO.toISOString().slice(0, 10)} Files`;

  it("large file streams to Drive under off with AGENTS=on", async () => {
    process.env.AGENTS = "on";
    const r = await saveLargeFileToDrive("A", "m1", "site.zip");
    expect(r).toEqual({ ok: true, url: "https://drive.google.com/file/d/id:site.zip/view" });
    expect(sidecarGet.mock.calls[0][0]).toBe("/agent-files/m1/site.zip");
    expect((sidecarGet.mock.calls[0][1] as { signal: AbortSignal }).signal).toBeInstanceOf(AbortSignal);
    expect(ensureFolder.mock.calls.map((c) => [c[1], c[4]])).toEqual([
      ["AI agents", { reason: "agent-deliverable" }],
      ["Content", { reason: "agent-deliverable" }],
      [`${DAY_AGO.toISOString().slice(0, 10)} Files`, { reason: "agent-deliverable" }],
    ]);
    const [parent, name, mime, , owner, opts] = uploadStream.mock.calls[0];
    expect([parent, name, mime, owner, opts]).toEqual([
      folder,
      "site.zip",
      "application/zip",
      { clientAccountId: "c1" },
      { reason: "agent-deliverable", signal: expect.any(AbortSignal) },
    ]);
    expect(uploadReplace).not.toHaveBeenCalled();
    expect(trashFile).not.toHaveBeenCalled();
    expect(store.messages[0].largeFiles).toEqual([
      { name: "site.zip", size: BYTES.length, sha256: sha(BYTES), driveFileId: "id:site.zip", driveUrl: "https://drive.google.com/file/d/id:site.zip/view" },
    ]);
  });

  it("saving again updates the same Drive file in place", async () => {
    process.env.AGENTS = "on";
    await saveLargeFileToDrive("A", "m1", "site.zip");
    await saveLargeFileToDrive("A", "m1", "site.zip");
    expect(uploadStream.mock.calls[1][5]).toEqual({ reason: "agent-deliverable", fileId: "id:site.zip", signal: expect.any(AbortSignal) });
  });

  it("off without AGENTS refuses large save", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    expect(await saveLargeFileToDrive("A", "m1", "site.zip")).toEqual({ ok: false, error: "Saving to Drive is off right now." });
    expect(sidecarGet).not.toHaveBeenCalled();
    expect(uploadStream).not.toHaveBeenCalled();
    expect((store.messages[0].largeFiles as Row[])[0].driveUrl).toBeUndefined();
    warn.mockRestore();
  });

  it("expired large file is refused without a fetch", async () => {
    process.env.AGENTS = "on";
    store.messages[0].finishedAt = new Date(Date.now() - 8 * 24 * 3600_000);
    expect(await saveLargeFileToDrive("A", "m1", "site.zip")).toEqual({ ok: false, error: EXPIRED });
    expect(sidecarGet).not.toHaveBeenCalled();
    expect(uploadStream).not.toHaveBeenCalled();
  });

  it("a sidecar 404 is expired too, with no folder made and nothing uploaded", async () => {
    process.env.AGENTS = "on";
    sidecarGet.mockImplementation(async () => new Response("gone", { status: 404 }));
    expect(await saveLargeFileToDrive("A", "m1", "site.zip")).toEqual({ ok: false, error: EXPIRED });
    expect(ensureFolder).not.toHaveBeenCalled();
    expect(uploadStream).not.toHaveBeenCalled();
  });

  it("sha mismatch aborts the upload and saves nothing", async () => {
    process.env.AGENTS = "on";
    sidecarGet.mockImplementation(async () => fileResponse("zip bytes, cut short"));
    uploadStream.mockImplementationOnce(googleLikeUpload("rejects"));
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await saveLargeFileToDrive("A", "m1", "site.zip")).toEqual({ ok: false, error: INCOMPLETE });
    expect((uploadStream.mock.calls[0][5] as UploadOpts).signal?.aborted).toBe(true);
    expect(trashFile).not.toHaveBeenCalled();
    expect((store.messages[0].largeFiles as Row[])[0].driveUrl).toBeUndefined();
    err.mockRestore();
  });

  it("sha mismatch trashes the upload", async () => {
    process.env.AGENTS = "on";
    sidecarGet.mockImplementation(async () => fileResponse("zip bytes, cut short"));
    uploadStream.mockImplementationOnce(googleLikeUpload("commits"));
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await saveLargeFileToDrive("A", "m1", "site.zip")).toEqual({ ok: false, error: INCOMPLETE });
    // Under off + AGENTS=on the trash passes the guard only with the agent-deliverable reason.
    expect(trashFile).toHaveBeenCalledWith("id:site.zip", { clientAccountId: "c1" }, { reason: "agent-deliverable" });
    expect((store.messages[0].largeFiles as Row[])[0].driveUrl).toBeUndefined();
    err.mockRestore();
  });

  it("a mismatch on a save in place stops offering the old link but keeps the id for a retry", async () => {
    process.env.AGENTS = "on";
    (store.messages[0].largeFiles as Row[])[0].driveFileId = "F1";
    (store.messages[0].largeFiles as Row[])[0].driveUrl = "https://drive.google.com/file/d/F1/view";
    sidecarGet.mockImplementation(async () => fileResponse("zip bytes, cut short"));
    uploadStream.mockImplementationOnce(googleLikeUpload("commits"));
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await saveLargeFileToDrive("A", "m1", "site.zip")).toEqual({ ok: false, error: INCOMPLETE });
    expect(uploadStream.mock.calls[0][5]).toEqual({ reason: "agent-deliverable", fileId: "F1", signal: expect.any(AbortSignal) });
    expect((store.messages[0].largeFiles as Row[])[0]).toMatchObject({ driveFileId: "F1", driveUrl: null });
    err.mockRestore();
  });

  it("a sidecar header that disagrees with the stored sha is refused before any upload", async () => {
    process.env.AGENTS = "on";
    sidecarGet.mockImplementation(async () => fileResponse(BYTES, "d".repeat(64)));
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await saveLargeFileToDrive("A", "m1", "site.zip")).toEqual({ ok: false, error: INCOMPLETE });
    expect(ensureFolder).not.toHaveBeenCalled();
    expect(uploadStream).not.toHaveBeenCalled();
    err.mockRestore();
  });

  it("a sidecar stream that breaks mid-file ends the Drive upload promptly", async () => {
    process.env.AGENTS = "on";
    const broken = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode("zip by"));
        setImmediate(() => c.error(new Error("socket hang up")));
      },
    });
    sidecarGet.mockImplementation(async () => new Response(broken, { status: 200, headers: { "Content-Length": String(BYTES.length), "X-Sha256": sha(BYTES) } }));
    uploadStream.mockImplementationOnce(googleLikeUpload("rejects"));
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    const started = Date.now();
    expect(await saveLargeFileToDrive("A", "m1", "site.zip")).toEqual({ ok: false, error: INCOMPLETE });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect((uploadStream.mock.calls[0][5] as UploadOpts).signal?.aborted).toBe(true);
    expect((store.messages[0].largeFiles as Row[])[0].driveUrl).toBeUndefined();
    err.mockRestore();
  });

  it("a Drive refusal after the upload took the stream closes the sidecar stream too", async () => {
    process.env.AGENTS = "on";
    // The sidecar sends a chunk and then goes quiet: only an abort ends this stream.
    const stalled = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode("zip by"));
      },
    });
    sidecarGet.mockImplementation(async () => new Response(stalled, { status: 200, headers: { "Content-Length": String(BYTES.length), "X-Sha256": sha(BYTES) } }));
    uploadStream.mockImplementationOnce(async () => {
      throw Object.assign(new Error("The user does not have sufficient permissions for this file."), { code: 403 });
    });
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await saveLargeFileToDrive("A", "m1", "site.zip")).toEqual({
      ok: false,
      error: "Saving to Drive failed. Try again; if it keeps failing, reconnect the client's Drive.",
    });
    expect((sidecarGet.mock.calls[0][1] as { signal: AbortSignal }).signal.aborted).toBe(true);
    expect(trashFile).not.toHaveBeenCalled();
    err.mockRestore();
  });

  it("a transfer still going after 10 minutes is aborted, on the sidecar and on Drive", async () => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
    try {
      process.env.AGENTS = "on";
      // One chunk, then the sidecar goes quiet without closing the stream.
      const stalled = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode("zip by"));
        },
      });
      sidecarGet.mockImplementation(async () => new Response(stalled, { status: 200, headers: { "Content-Length": String(BYTES.length), "X-Sha256": sha(BYTES) } }));
      uploadStream.mockImplementationOnce(googleLikeUpload("rejects"));
      const err = jest.spyOn(console, "error").mockImplementation(() => {});
      let settled = false;
      const saving = saveLargeFileToDrive("A", "m1", "site.zip").finally(() => {
        settled = true;
      });
      for (let i = 0; i < 20 && uploadStream.mock.calls.length === 0; i++) await new Promise((r) => setImmediate(r));
      expect(uploadStream).toHaveBeenCalledTimes(1);
      const sidecarSignal = (sidecarGet.mock.calls[0][1] as { signal: AbortSignal }).signal;
      const driveSignal = (uploadStream.mock.calls[0][5] as UploadOpts).signal!;
      jest.advanceTimersByTime(10 * 60 * 1000 - 1);
      await new Promise((r) => setImmediate(r));
      expect(settled).toBe(false);
      jest.advanceTimersByTime(1);
      expect(await saving).toEqual({ ok: false, error: INCOMPLETE });
      expect(sidecarSignal.aborted).toBe(true);
      expect(driveSignal.aborted).toBe(true);
      expect((store.messages[0].largeFiles as Row[])[0].driveUrl).toBeUndefined();
      err.mockRestore();
    } finally {
      jest.useRealTimers();
    }
  });

  it("agency-level chat refuses", async () => {
    process.env.AGENTS = "on";
    expect(await saveLargeFileToDrive("A", "m9", "site.zip")).toEqual({ ok: false, error: "Save to Drive needs a client chat." });
    expect(sidecarGet).not.toHaveBeenCalled();
  });

  it("agency B can't save agency A's large file", async () => {
    process.env.AGENTS = "on";
    expect(await saveLargeFileToDrive("B", "m1", "site.zip")).toEqual({ ok: false, error: "Not found." });
    expect(sidecarGet).not.toHaveBeenCalled();
    expect(uploadStream).not.toHaveBeenCalled();
  });

  it("a name the message doesn't list is not found", async () => {
    process.env.AGENTS = "on";
    expect(await saveLargeFileToDrive("A", "m1", "other.zip")).toEqual({ ok: false, error: "That file wasn't saved from the run." });
    expect(sidecarGet).not.toHaveBeenCalled();
  });

  it("a stored run file goes through uploadReplace, in place when a fileId is given", async () => {
    process.env.AGENTS = "on";
    const r = await saveRunFileToDrive("A", {
      clientAccountId: "c1",
      chatId: "chat1",
      messageId: "m1",
      agentKey: "content",
      name: "chart.png",
      folderName: "Saved",
      fileId: "F1",
    });
    expect(r).toEqual({ ok: true, url: "https://drive.test/chart.png", fileId: "id:chart.png" });
    const [parent, name, mime, buf, , opts] = uploadReplace.mock.calls[0];
    expect([parent, name, mime, buf.toString(), opts]).toEqual(["root/AI agents/Content/Saved", "chart.png", "image/png", "png", { reason: "agent-deliverable", fileId: "F1" }]);
    expect(sidecarGet).not.toHaveBeenCalled();
  });
});
