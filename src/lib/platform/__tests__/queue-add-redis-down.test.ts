/** @jest-environment node */
// Final review finding 2: while the shared producer connection isn't ready (connecting /
// reconnecting), Queue.add waits for `ready` and, with the forever retry, can hang. A TCP server
// that accepts connections but never answers keeps a real ioredis stuck before `ready` (a plain
// closed port fails fast with "Connection is closed", so it can't show the hang). Two Queues share
// the connection, like the app's producers.
import net from "node:net";
import { Queue } from "bullmq";
import { createRedisConnection } from "@/lib/platform/redis-options";
import { addWithTimeout, QueueAddTimeoutError } from "@/lib/platform/queue-add";

it("rejects within the timeout while two queues share a producer connection that never gets ready", async () => {
  const sockets: net.Socket[] = [];
  const server = net.createServer((s) => {
    sockets.push(s);
    s.on("error", () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;

  const conn = createRedisConnection("producer", `redis://127.0.0.1:${port}`);
  conn.on("error", () => {});
  const first = new Queue("queue-add-test-a", { connection: conn });
  const second = new Queue("queue-add-test-b", { connection: conn });
  first.on("error", () => {});
  second.on("error", () => {});
  try {
    const started = Date.now();
    await expect(addWithTimeout(first, "job", { n: 1 }, { jobId: "a1" }, 300)).rejects.toBeInstanceOf(
      QueueAddTimeoutError,
    );
    await expect(addWithTimeout(second, "job", { n: 2 }, undefined, 300)).rejects.toBeInstanceOf(
      QueueAddTimeoutError,
    );
    expect(conn.status).not.toBe("ready");
    expect(Date.now() - started).toBeLessThan(3000);
  } finally {
    // The adds that timed out are still waiting on the connection: ending it settles them.
    conn.disconnect();
    await Promise.race([
      Promise.allSettled([first.close(), second.close()]),
      new Promise((resolve) => setTimeout(resolve, 1000).unref()),
    ]);
    for (const s of sockets) s.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 10_000);
