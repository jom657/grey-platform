import prisma from "@/lib/prisma";
import { getTask, readClientDetails } from "../reads";
import { completeTask } from "../writes";
import { withMuse } from "../pipeline";
import { hashMuseToken, MUSE_TOKEN_PREFIX } from "../token";
import { resetMuseRateLimitForTests } from "../rate-limit";

jest.mock("@/lib/agents/queue", () => ({
  getRedisConnection: () => {
    throw new Error("no redis in tests");
  },
}));
jest.mock("@/lib/activity", () => ({
  ActivityTypes: { TASK_MOVED: "TASK_MOVED", COMMENT_ADDED: "COMMENT_ADDED" },
  logActivity: jest.fn(),
}));
jest.mock("@/lib/onboarding/forms", () => ({ getProjectFormsData: jest.fn() }));
jest.mock("@/lib/clients/brain-context", () => ({ buildClientContext: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    task: { findFirst: jest.fn(), update: jest.fn(), aggregate: jest.fn() },
    column: { findMany: jest.fn(), findFirst: jest.fn() },
    comment: { create: jest.fn() },
    notification: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    projectOverview: { findUnique: jest.fn() },
    user: { upsert: jest.fn().mockResolvedValue({ id: "bot" }) },
    museKey: { findUnique: jest.fn(), update: jest.fn().mockReturnValue({ catch: () => {} }) },
    museAuditLog: { create: jest.fn().mockResolvedValue({}), findUnique: jest.fn() },
    $transaction: jest.fn().mockResolvedValue([]),
  },
}));

const p = prisma as unknown as {
  task: { findFirst: jest.Mock; update: jest.Mock; aggregate: jest.Mock };
  column: { findMany: jest.Mock; findFirst: jest.Mock };
  comment: { create: jest.Mock };
  projectOverview: { findUnique: jest.Mock };
  museKey: { findUnique: jest.Mock };
  museAuditLog: { create: jest.Mock; findUnique: jest.Mock };
  $transaction: jest.Mock;
};

beforeEach(() => {
  jest.clearAllMocks();
  resetMuseRateLimitForTests();
  p.column.findMany.mockResolvedValue([{ subprojectId: "b1", position: 0 }]);
});

describe("reads", () => {
  it("scopes task lookups to the key's project (foreign task → 404)", async () => {
    p.task.findFirst.mockResolvedValue(null);
    await expect(getTask("projA", "taskOfProjB")).rejects.toMatchObject({ status: 404 });
    expect(p.task.findFirst.mock.calls[0][0].where).toEqual({ id: "taskOfProjB", projectId: "projA" });
  });

  it("drops [INTERNAL] comments and builds Drive links", async () => {
    p.task.findFirst.mockResolvedValue({
      id: "t1",
      title: "Upload logo",
      description: null,
      priority: "HIGH",
      dueDate: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      subprojectId: "b1",
      subproject: { name: "Client Tasks" },
      column: { name: "To Do", position: 0 },
      assignees: [{ name: "Jom" }],
      subtasks: [],
      links: [],
      attachments: [
        { originalName: "logo.png", mimeType: "image/png", url: "/uploads/x", storageType: "google_drive", driveFileId: "abc", createdAt: new Date() },
      ],
      comments: [
        { content: "Please upload the SVG", createdAt: new Date(), author: { name: "Jom", role: "MEMBER" } },
        { content: "[INTERNAL] client is slow to reply", createdAt: new Date(), author: { name: "Jom", role: "MEMBER" } },
      ],
    });
    const t = await getTask("projA", "t1");
    expect(t.status).toBe("todo");
    expect(t.comments).toHaveLength(1);
    expect(t.comments[0].content).toBe("Please upload the SVG");
    expect(t.attachments[0].url).toBe("https://drive.google.com/file/d/abc/view");
  });

  it("never selects credentials and strips credential sections", async () => {
    p.projectOverview.findUnique.mockResolvedValue({
      brandColors: '["#000"]',
      brandFonts: null,
      brandNotes: null,
      onboardingNotes: null,
      notes: "Prefers texts",
      sectionData: JSON.stringify({ allLogins: [{ password: "secret" }], keywords: ["a"] }),
      updatedAt: new Date(),
      links: [],
      checklist: [],
      files: [],
    });
    const r = await readClientDetails("projA");
    const select = p.projectOverview.findUnique.mock.calls[0][0].select;
    expect(select.credentials).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain("secret");
    expect(r.details?.sections).toEqual({ keywords: ["a"] });
  });
});

describe("writes", () => {
  const task = {
    id: "t1",
    title: "Upload Team Photos",
    subprojectId: "b1",
    column: { id: "c1", name: "To Do" },
    assignees: [{ id: "u2" }],
    project: { ownerId: "u1", name: "Rise Up" },
  };

  it("moves the task to Done and posts the summary", async () => {
    p.task.findFirst.mockResolvedValue(task);
    p.column.findFirst.mockResolvedValue({ id: "cDone", name: "Done" });
    p.task.aggregate.mockResolvedValue({ _max: { position: 4 } });
    const r = await completeTask("projA", "t1", { summary: "Uploaded 12 photos", files: ["https://drive.google.com/x"], notes: "" });
    expect(r).toMatchObject({ ok: true, alreadyDone: false, status: "done" });
    expect(p.task.update).toHaveBeenCalledWith({ where: { id: "t1" }, data: { columnId: "cDone", position: 5 } });
    expect(p.comment.create.mock.calls[0][0].data.content).toContain("Uploaded 12 photos");
    expect(p.comment.create.mock.calls[0][0].data.authorId).toBe("bot");
  });

  it("is a no-op when already done", async () => {
    p.task.findFirst.mockResolvedValue({ ...task, column: { id: "cDone", name: "Done" } });
    const r = await completeTask("projA", "t1", { summary: "x", files: [], notes: "" });
    expect(r.alreadyDone).toBe(true);
    expect(p.$transaction).not.toHaveBeenCalled();
  });

  it("returns 409 when the board has no Done column", async () => {
    p.task.findFirst.mockResolvedValue(task);
    p.column.findFirst.mockResolvedValue(null);
    await expect(completeTask("projA", "t1", { summary: "x", files: [], notes: "" })).rejects.toMatchObject({ status: 409 });
  });
});

describe("pipeline", () => {
  const token = `${MUSE_TOKEN_PREFIX}testtoken`;
  const call = (handler: ReturnType<typeof withMuse>, init: RequestInit = {}, auth = `Bearer ${token}`) =>
    handler(
      new Request("https://app.test/api/muse/v1/x", { ...init, headers: { authorization: auth, ...(init.headers ?? {}) } }),
      { params: Promise.resolve({}) }
    );

  it("401s an unknown key and still audits", async () => {
    p.museKey.findUnique.mockResolvedValue(null);
    const res = await call(withMuse("read", async () => ({ hi: 1 })));
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(p.museAuditLog.create).toHaveBeenCalled();
  });

  it("401s a revoked key", async () => {
    p.museKey.findUnique.mockResolvedValue({ id: "k1", projectId: "projA", revokedAt: new Date(), expiresAt: null });
    expect((await call(withMuse("read", async () => ({})))).status).toBe(401);
  });

  it("401s a key on a white-label client's project, without running the handler", async () => {
    p.museKey.findUnique.mockResolvedValue({
      id: "k1",
      projectId: "projWL",
      revokedAt: null,
      expiresAt: null,
      project: { clientAccount: { agency: { kind: "WHITE_LABEL" } } },
    });
    const handler = jest.fn();
    expect((await call(withMuse("read", handler))).status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
  });

  it("keeps working for a house client's project", async () => {
    p.museKey.findUnique.mockResolvedValue({
      id: "k1",
      projectId: "projH",
      revokedAt: null,
      expiresAt: null,
      project: { clientAccount: { agency: { kind: "HOUSE" } } },
    });
    expect((await call(withMuse("read", async () => ({ ok: 1 })))).status).toBe(200);
  });

  it("looks keys up by hash and passes the project to the handler", async () => {
    p.museKey.findUnique.mockResolvedValue({ id: "k1", projectId: "projA", revokedAt: null, expiresAt: null });
    const res = await call(withMuse("read", async ({ ctx }) => ({ project: ctx.projectId })));
    expect(p.museKey.findUnique.mock.calls[0][0].where).toEqual({ tokenHash: hashMuseToken(token) });
    expect(await res.json()).toEqual({ project: "projA" });
  });

  it("rate limits writes per project with Retry-After", async () => {
    p.museKey.findUnique.mockResolvedValue({ id: "k1", projectId: "projRL", revokedAt: null, expiresAt: null });
    p.museAuditLog.findUnique.mockResolvedValue(null);
    const h = withMuse("write", async () => ({ ok: true }));
    for (let i = 0; i < 10; i++) expect((await call(h, { method: "POST", body: "{}" })).status).toBe(200);
    const res = await call(h, { method: "POST", body: "{}" });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("replays an Idempotency-Key without running the handler", async () => {
    p.museKey.findUnique.mockResolvedValue({ id: "k1", projectId: "projI", revokedAt: null, expiresAt: null });
    p.museAuditLog.findUnique.mockResolvedValue({ status: 200, responseBody: '{"ok":true,"task":"A"}' });
    const handler = jest.fn();
    const res = await call(withMuse("write", handler), { method: "POST", body: "{}", headers: { "idempotency-key": "abc" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, task: "A" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects oversized and non-JSON bodies", async () => {
    p.museKey.findUnique.mockResolvedValue({ id: "k1", projectId: "projB", revokedAt: null, expiresAt: null });
    const h = withMuse("write", async () => ({ ok: true }));
    expect((await call(h, { method: "POST", body: "x".repeat(17 * 1024) })).status).toBe(413);
    expect((await call(h, { method: "POST", body: "not json" })).status).toBe(400);
  });
});
