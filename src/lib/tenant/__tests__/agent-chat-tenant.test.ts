// Agent chats are a third tenant carrier (Plan 5 Task 1): an AgentChat holds
// its own agencyId (equal to its client's by a composite FK, or alone for an
// agency-level chat), and its messages and files reach it in one hop.
const mockCount = jest.fn();

jest.mock("@/lib/prisma", () => {
  type Hook = (p: { model: string; operation: string; args: unknown; query: (a: unknown) => Promise<unknown> }) => Promise<unknown>;
  const delegate = (hook: Hook, model: string) =>
    new Proxy(
      {},
      { get: (_t, operation: string) => (args: unknown) => hook({ model, operation, args, query: async (a) => a }) },
    );
  const client = {
    clientAccount: { count: (...a: unknown[]) => mockCount(...a) },
    $extends: (cfg: { query: { $allModels: { $allOperations: Hook } } }) => ({
      agentChat: delegate(cfg.query.$allModels.$allOperations, "AgentChat"),
    }),
  };
  return { __esModule: true, default: client, prisma: client };
});

import { tenantDb } from "@/lib/tenant/db";
import { PLATFORM_ONLY_MODELS, TENANT_MODELS, TenantModelError } from "@/lib/tenant/model-paths";
import { tenantWhere } from "@/lib/tenant/scope";

type Args = { data: Record<string, unknown>; where?: unknown };
// The mocked client echoes the (checked) args back.
const chats = () => (tenantDb("agA") as unknown as { agentChat: Record<string, (a: unknown) => Promise<Args>> }).agentChat;

beforeEach(() => mockCount.mockReset());

describe("agent chat tenant models", () => {
  it("AgentChat is a carrier", () => {
    expect(TENANT_MODELS.AgentChat.carrier).toBe("AgentChat");
    expect(TENANT_MODELS.AgentChat.path).toEqual([]);
    expect(TENANT_MODELS.AgentChat.parent).toEqual({ relation: "clientAccount", fk: "clientAccountId", model: "ClientAccount" });
    expect(tenantWhere("AgentChat", "agA")).toEqual({ agencyId: "agA" });
  });

  it("AgentChatMessage reaches AgentChat", () => {
    for (const m of ["AgentChatMessage", "AgentFile"]) {
      expect({ m, path: TENANT_MODELS[m].path, carrier: TENANT_MODELS[m].carrier }).toEqual({ m, path: ["chat"], carrier: "AgentChat" });
      expect(tenantWhere(m, "agA")).toEqual({ chat: { agencyId: "agA" } });
    }
  });

  it("AgentUsage is platform only", () => {
    expect(PLATFORM_ONLY_MODELS).toContain("AgentUsage");
    expect(TENANT_MODELS.AgentUsage).toBeUndefined();
  });
});

describe("agentChat through tenantDb", () => {
  it("create forces the agency", async () => {
    await expect(chats().create({ data: { agencyId: "agB", agentKey: "seo", title: "t", createdById: "u1" } })).rejects.toThrow(
      new TenantModelError("A chat can only be created for this agency"),
    );
    await expect(
      chats().create({ data: { agencyId: "agB", clientAccountId: "c1", agentKey: "seo", title: "t", createdById: "u1" } }),
    ).rejects.toThrow("A chat can only be created for this agency");
  });

  it("create without a client is allowed", async () => {
    const out = await chats().create({ data: { agentKey: "seo", title: "t", createdById: "u1" } });
    expect(out.data).toEqual({ agentKey: "seo", title: "t", createdById: "u1", agencyId: "agA" });
    expect(mockCount).not.toHaveBeenCalled();
  });

  it("create with a client checks the client belongs to the agency", async () => {
    mockCount.mockResolvedValueOnce(1);
    const out = await chats().create({ data: { clientAccountId: "c1", agentKey: "seo", title: "t", createdById: "u1" } });
    expect(out.data).toEqual({ clientAccountId: "c1", agentKey: "seo", title: "t", createdById: "u1", agencyId: "agA" });
    expect(mockCount).toHaveBeenCalledWith({ where: { id: "c1", agencyId: "agA" } });

    mockCount.mockResolvedValueOnce(0);
    await expect(chats().create({ data: { clientAccountId: "cB", agentKey: "seo", title: "t", createdById: "u1" } })).rejects.toThrow(
      TenantModelError,
    );
  });

  it("create refuses the agency relation", async () => {
    await expect(
      chats().create({ data: { agency: { connect: { id: "agA" } }, agentKey: "seo", title: "t", createdById: "u1" } }),
    ).rejects.toThrow(TenantModelError);
  });

  it("update can't move a chat", async () => {
    await expect(chats().update({ where: { id: "ch1" }, data: { agencyId: "agB" } })).rejects.toThrow(TenantModelError);
    await expect(chats().update({ where: { id: "ch1" }, data: { agencyId: "agA" } })).rejects.toThrow(TenantModelError);
  });

  it("update is scoped to the agency's own chats", async () => {
    const out = await chats().update({ where: { id: "ch1" }, data: { title: "new" } });
    expect(out.where).toEqual({ id: "ch1", AND: [{ agencyId: "agA" }] });
  });
});
