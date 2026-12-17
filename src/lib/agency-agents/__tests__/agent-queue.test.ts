/** @jest-environment node */
const add = jest.fn();
jest.mock("bullmq", () => ({
  Queue: jest.fn().mockImplementation(() => ({ add })),
  Worker: jest.fn(),
  DelayedError: class DelayedError extends Error {},
}));
jest.mock("@/lib/agents/queue", () => ({ getRedisConnection: jest.fn(), getWorkerRedisConnection: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agentChatMessage: { findUnique: jest.fn(), updateMany: jest.fn() } },
}));
jest.mock("@/lib/agency-agents/chat-run", () => ({ runChatMessage: jest.fn(), RUNNER_UNAVAILABLE: "unavailable" }));
const broadcast = jest.fn();
jest.mock("@/lib/agents/skills/run-broadcaster", () => ({ broadcastRunEvent: (...a: unknown[]) => broadcast(...a) }));

import { DelayedError } from "bullmq";
import prisma from "@/lib/prisma";
import { runChatMessage } from "@/lib/agency-agents/chat-run";
import { enqueueAgentRun } from "@/lib/agency-agents/queue";
import { processAgentJob, processAgentJobInline } from "@/lib/agency-agents/worker";
import { acquireRunSlot, releaseRunSlot } from "@/lib/agency-agents/run-registry";

const find = prisma.agentChatMessage.findUnique as jest.Mock;
const run = runChatMessage as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  run.mockReset();
  stored("AGENCY");
});

/** The stored chat says which level the job runs at. */
const stored = (access: "AGENCY" | "TEAM") => find.mockResolvedValue({ chat: { agencyId: "a1", access } });
const AGENCY = { agencyId: "a1", access: "AGENCY" } as const;
const TEAM = { agencyId: "a1", access: "TEAM" } as const;
/** True when that place is free (it is put back). */
function isFree(slot: typeof AGENCY | typeof TEAM): boolean {
  const got = acquireRunSlot(slot);
  if (got) releaseRunSlot(slot);
  return got;
}

describe("enqueueAgentRun", () => {
  it("adds the job with id run-<messageId>", async () => {
    add.mockResolvedValue(undefined);
    await enqueueAgentRun("m1");
    expect(add).toHaveBeenCalledWith("run", { messageId: "m1" }, { jobId: "run-m1" });
    expect(run).not.toHaveBeenCalled();
  });
  it("runs inline in development when add rejects", async () => {
    add.mockRejectedValue(new Error("redis down"));
    run.mockResolvedValue(undefined);
    await enqueueAgentRun("m1");
    await new Promise((r) => setTimeout(r, 50));
    expect(run).toHaveBeenCalledWith("m1");
  });
  it("in production marks the reply FAILED and does not run inline", async () => {
    const env = process.env as Record<string, string | undefined>;
    const old = env.NODE_ENV;
    env.NODE_ENV = "production";
    try {
      add.mockRejectedValue(new Error("redis down"));
      (prisma.agentChatMessage.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      find.mockResolvedValue({ chatId: "c1" });
      await expect(enqueueAgentRun("m1")).resolves.toBeUndefined();
      await new Promise((r) => setTimeout(r, 50));
      expect(run).not.toHaveBeenCalled();
      expect(prisma.agentChatMessage.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: "FAILED", error: "unavailable" }) }),
      );
      expect(broadcast).toHaveBeenCalledWith(expect.any(String), { type: "error", message: "unavailable" });
    } finally {
      env.NODE_ENV = old;
    }
  });
});

describe("processAgentJob", () => {
  const job = () => ({ data: { messageId: "m1" }, moveToDelayed: jest.fn() });

  it.each([
    ["AGENCY", AGENCY, TEAM],
    ["TEAM", TEAM, AGENCY],
  ] as const)("delays a %s job when its place is taken: it doesn't run and holds no place", async (access, own, other) => {
    stored(access);
    expect(acquireRunSlot(own)).toBe(true);
    const j = job();
    const before = Date.now();
    await expect(processAgentJob(j as never, "tok")).rejects.toBeInstanceOf(DelayedError);
    expect(j.moveToDelayed).toHaveBeenCalledWith(expect.any(Number), "tok");
    expect(j.moveToDelayed.mock.calls[0][0] - before).toBeGreaterThanOrEqual(5000);
    expect(run).not.toHaveBeenCalled();
    // Only the run that had the place gives it back.
    expect(isFree(own)).toBe(false);
    expect(isFree(other)).toBe(true);
    releaseRunSlot(own);
    expect(isFree(own)).toBe(true);
  });

  it.each([
    ["AGENCY", AGENCY, TEAM],
    ["TEAM", TEAM, AGENCY],
  ] as const)("a %s run takes its own level's place only, and gives it back when it throws", async (access, own, other) => {
    stored(access);
    run.mockImplementation(async () => {
      expect([isFree(own), isFree(other)]).toEqual([false, true]);
      throw new Error("boom");
    });
    await expect(processAgentJob(job() as never, "tok")).rejects.toThrow("boom");
    expect(isFree(own)).toBe(true);
  });
});

describe("processAgentJob when the database drops", () => {
  it("delays the job when its message can't be read, holds no place, and runs the next time", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    find.mockRejectedValueOnce(new Error("Connection terminated unexpectedly"));
    const j = { data: { messageId: "m1" }, moveToDelayed: jest.fn() };
    const before = Date.now();
    await expect(processAgentJob(j as never, "tok")).rejects.toBeInstanceOf(DelayedError);
    expect(j.moveToDelayed).toHaveBeenCalledTimes(1);
    expect(j.moveToDelayed).toHaveBeenCalledWith(expect.any(Number), "tok");
    expect(j.moveToDelayed.mock.calls[0][0] - before).toBeGreaterThanOrEqual(5000);
    expect(run).not.toHaveBeenCalled();
    expect([isFree(AGENCY), isFree(TEAM)]).toEqual([true, true]);

    await processAgentJob(j as never, "tok");
    expect(run).toHaveBeenCalledWith("m1");
    expect(isFree(AGENCY)).toBe(true);
  });
});

describe("processAgentJobInline", () => {
  it.each([
    ["AGENCY", AGENCY, TEAM],
    ["TEAM", TEAM, AGENCY],
  ] as const)("a %s run takes its own level's place only, and gives it back when it throws", async (access, own, other) => {
    stored(access);
    run.mockImplementation(async () => {
      expect([isFree(own), isFree(other)]).toEqual([false, true]);
      throw new Error("boom");
    });
    await expect(processAgentJobInline("m1")).rejects.toThrow("boom");
    expect(isFree(own)).toBe(true);
  });

  it("fails the message visibly when the agency slot never frees, without running", async () => {
    jest.useFakeTimers();
    try {
      expect(acquireRunSlot(AGENCY)).toBe(true);
      (prisma.agentChatMessage.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      find.mockImplementation(async (args: { select: Record<string, unknown> }) =>
        "chat" in args.select ? { chat: AGENCY } : { chatId: "c1" },
      );
      const p = processAgentJobInline("m1");
      await jest.advanceTimersByTimeAsync(61_000);
      await p;
      expect(run).not.toHaveBeenCalled();
      expect(prisma.agentChatMessage.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: "FAILED", error: "unavailable" }) }),
      );
      expect(broadcast).toHaveBeenCalledWith(expect.any(String), { type: "error", message: "unavailable" });
    } finally {
      releaseRunSlot(AGENCY);
      jest.useRealTimers();
    }
  });
});
