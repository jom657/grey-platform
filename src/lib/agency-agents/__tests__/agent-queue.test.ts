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
import { acquireAgencySlot, releaseAgencySlot } from "@/lib/agency-agents/run-registry";

const find = prisma.agentChatMessage.findUnique as jest.Mock;
const run = runChatMessage as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  find.mockResolvedValue({ chat: { agencyId: "a1", agency: { kind: "CUSTOMER" } } });
});

describe("enqueueAgentRun", () => {
  it("adds the job with id run:<messageId>", async () => {
    add.mockResolvedValue(undefined);
    await enqueueAgentRun("m1");
    expect(add).toHaveBeenCalledWith("run", { messageId: "m1" }, { jobId: "run:m1" });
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

  it("delays when the agency slot is taken, without running", async () => {
    expect(acquireAgencySlot("a1", false)).toBe(true);
    const j = job();
    await expect(processAgentJob(j as never, "tok")).rejects.toBeInstanceOf(DelayedError);
    expect(j.moveToDelayed).toHaveBeenCalledWith(expect.any(Number), "tok");
    expect(run).not.toHaveBeenCalled();
    releaseAgencySlot("a1");
  });

  it("releases the slot after a run that throws", async () => {
    run.mockRejectedValue(new Error("boom"));
    await expect(processAgentJob(job() as never, "tok")).rejects.toThrow("boom");
    expect(acquireAgencySlot("a1", false)).toBe(true);
    releaseAgencySlot("a1");
  });
});

describe("processAgentJobInline", () => {
  it("fails the message visibly when the agency slot never frees, without running", async () => {
    jest.useFakeTimers();
    try {
      expect(acquireAgencySlot("a1", false)).toBe(true);
      (prisma.agentChatMessage.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      find.mockImplementation(async (args: { select: Record<string, unknown> }) =>
        "chat" in args.select ? { chat: { agencyId: "a1", agency: { kind: "CUSTOMER" } } } : { chatId: "c1" },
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
      releaseAgencySlot("a1");
      jest.useRealTimers();
    }
  });
});
