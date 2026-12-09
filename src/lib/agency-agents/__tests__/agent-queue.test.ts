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
  default: { agentChatMessage: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/agency-agents/chat-run", () => ({ runChatMessage: jest.fn() }));

import { DelayedError } from "bullmq";
import prisma from "@/lib/prisma";
import { runChatMessage } from "@/lib/agency-agents/chat-run";
import { enqueueAgentRun } from "@/lib/agency-agents/queue";
import { processAgentJob } from "@/lib/agency-agents/worker";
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
  it("runs inline when add rejects", async () => {
    add.mockRejectedValue(new Error("redis down"));
    run.mockResolvedValue(undefined);
    await enqueueAgentRun("m1");
    expect(run).toHaveBeenCalledWith("m1");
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
