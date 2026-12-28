/**
 * @jest-environment node
 */
// sendAgentMessage's per-chat lock against a real platform_* database, through the real tenantDb
// and its interactive $transaction: two sends fired at once on one chat give exactly one queued
// reply, and the other gets "This chat is already running.". Only the portal session, the queue
// and the worker switch are mocked. Runs only when TENANT_TEST_DATABASE_URL is set; run with
// --runInBand. It uses agency-level chats (no client rows) in an agency that may run agents (the
// house agency, or one with the agent switched on), and deletes every chat it made in afterAll
// (messages cascade).
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth() }));
const enqueueAgentRun = jest.fn(async () => undefined);
jest.mock("@/lib/agency-agents/queue", () => ({ enqueueAgentRun: (...a: unknown[]) => enqueueAgentRun(...(a as [])) }));
jest.mock("@/lib/platform/outbound", () => ({
  ...jest.requireActual("@/lib/platform/outbound"),
  agentWorkerExpected: () => true,
}));

import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
const TITLE = "CANARY_AGENT_CHAT_LOCK_TEST";
const ROUNDS = 5;
jest.setTimeout(180000);

run("sendAgentMessage lock against a real database", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded after the env is set
  let prisma: any, a: typeof import("../agency-agent-chat");
  let agencyId: string, userId: string;
  const made: string[] = [];

  async function cleanup() {
    // Only this test's chats: the ids it made, plus leftovers with its marker title and no client.
    await prisma.agentChat.deleteMany({
      where: { OR: [{ id: { in: made } }, { title: TITLE, clientAccountId: null, createdById: userId }] },
    });
  }

  beforeAll(async () => {
    assertPlatformDatabase(URL_);
    process.env.DATABASE_URL = URL_;
    prisma = (await import("@/lib/prisma")).default;
    a = await import("../agency-agent-chat");
    const { agentAccessBlock } = await import("@/lib/agency-agents/features");
    const { agentRunCapBlock } = await import("@/lib/agency-agents/usage");
    const agencies: { id: string; kind: string; features: string[] }[] = await prisma.agency.findMany({
      select: { id: true, kind: true, features: true },
      orderBy: { kind: "asc" },
    });
    const usable = [];
    for (const ag of agencies) {
      if (agentAccessBlock(ag, "AGENCY") === null && (await agentRunCapBlock(ag.id)) === null) usable.push(ag);
    }
    const pick = usable.find((ag) => ag.kind === "HOUSE") ?? usable[0];
    if (!pick) throw new Error("No agency in this database may run the AI agent");
    agencyId = pick.id;
    userId = (await prisma.user.findFirstOrThrow({ where: { role: "ADMIN", isActive: true }, select: { id: true } })).id;
    portalAuth.mockResolvedValue({ viewer: "team", userId, agencyId, teamRole: "ADMIN", canWrite: true });
    await cleanup();
  });

  afterAll(async () => {
    if (!prisma) return;
    try {
      await cleanup();
    } finally {
      await prisma.$disconnect();
    }
  });

  it(`two concurrent sends on one chat queue exactly one reply (${ROUNDS} rounds)`, async () => {
    for (let i = 0; i < ROUNDS; i++) {
      enqueueAgentRun.mockClear();
      const chat = await prisma.agentChat.create({
        data: { agencyId, clientAccountId: null, agentKey: "assistant", access: "AGENCY", title: TITLE, createdById: userId },
        select: { id: true },
      });
      made.push(chat.id);

      const results = await Promise.all([
        a.sendAgentMessage({ chatId: chat.id, text: `Lock test ${i} first` }),
        a.sendAgentMessage({ chatId: chat.id, text: `Lock test ${i} second` }),
      ]);
      const ok = results.filter((r) => "messageId" in r);
      const refused = results.filter((r) => "error" in r);
      expect(ok).toHaveLength(1);
      expect(refused).toEqual([{ error: "This chat is already running." }]);

      const rows: { role: string; status: string | null; createdAt: Date }[] = await prisma.agentChatMessage.findMany({
        where: { chatId: chat.id },
        orderBy: { createdAt: "asc" },
        select: { role: true, status: true, createdAt: true },
      });
      expect(rows.map((r) => [r.role, r.status])).toEqual([
        ["USER", null],
        ["ASSISTANT", "QUEUED"],
      ]);
      expect(rows[1].createdAt.getTime()).toBeGreaterThan(rows[0].createdAt.getTime());
      expect(enqueueAgentRun).toHaveBeenCalledTimes(1);
    }
  });
});
