/** @jest-environment node */
/** The website queue: its own worker, one step at a time, and what happens when Redis is down. */
const add = jest.fn();
const Worker = jest.fn().mockImplementation(() => ({ on: jest.fn() }));
jest.mock("bullmq", () => ({
  Queue: jest.fn().mockImplementation(() => ({ add })),
  Worker: function (...a: unknown[]) {
    return Worker(...a);
  },
}));
jest.mock("@/lib/agents/queue", () => ({ getRedisConnection: jest.fn(), getWorkerRedisConnection: jest.fn() }));
const updateManyAndReturn = jest.fn();
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { websiteMessage: { updateManyAndReturn: (a: unknown) => updateManyAndReturn(a) } },
}));
const run = jest.fn();
jest.mock("@/lib/websites/run", () => ({ runWebsiteMessage: (id: string) => run(id) }));
const broadcast = jest.fn();
jest.mock("@/lib/agents/skills/run-broadcaster", () => ({ broadcastRunEvent: (...a: unknown[]) => broadcast(...a) }));

import { enqueueWebsiteRun } from "../queue";
import { startWebsiteWorker } from "../worker";

const UNAVAILABLE = "The agent runner isn't available right now. Please try again later.";
const settle = () => new Promise((r) => setTimeout(r, 50));
const env = process.env as Record<string, string | undefined>;
const NODE_ENV = env.NODE_ENV;

let error: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  run.mockReset().mockResolvedValue(undefined);
  add.mockReset().mockResolvedValue(undefined);
  error = jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  env.NODE_ENV = NODE_ENV;
  error.mockRestore();
});

it("starts a worker of its own that runs one job at a time", async () => {
  startWebsiteWorker();
  const [name, work, options] = Worker.mock.calls[0];
  expect([name, options.concurrency]).toEqual(["website-builder", 1]);
  await work({ data: { messageId: "m1" } });
  expect(run).toHaveBeenCalledWith("m1");
});

it("queues a reply once", async () => {
  await enqueueWebsiteRun("m1");
  expect(add).toHaveBeenCalledWith("run", { messageId: "m1" }, { jobId: "run-m1" });
  expect(run).not.toHaveBeenCalled();
});

it("without Redis on a developer's machine, runs one after the other", async () => {
  add.mockRejectedValue(new Error("redis down"));
  let finish = () => {};
  run.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
  await enqueueWebsiteRun("m1");
  await enqueueWebsiteRun("m2");
  await settle();
  expect(run.mock.calls).toEqual([["m1"]]);
  finish();
  await settle();
  expect(run.mock.calls).toEqual([["m1"], ["m2"]]);
});

it("without Redis in production, fails the waiting reply and runs nothing", async () => {
  env.NODE_ENV = "production";
  add.mockRejectedValue(new Error("redis down"));
  updateManyAndReturn.mockResolvedValue([{ buildId: "b1" }]);
  await enqueueWebsiteRun("m1");
  await settle();
  expect(run).not.toHaveBeenCalled();
  expect(updateManyAndReturn).toHaveBeenCalledWith(
    expect.objectContaining({ where: { id: "m1", status: "QUEUED" }, data: { status: "FAILED", error: UNAVAILABLE, finishedAt: expect.any(Date) } }),
  );
  expect(broadcast).toHaveBeenCalledWith("website:b1", { type: "error", message: UNAVAILABLE });
});
