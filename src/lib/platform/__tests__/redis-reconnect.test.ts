// Final review I-1: the shared Redis connection must come back after an outage
// of any length (the old retryStrategy gave up after 3 tries and the connection
// ended for good), and /api/health must follow it: 503 while Redis is down,
// 200 once it is back. A tiny RESP server stands in for Redis.
import net from "node:net";
import type IORedis from "ioredis";
import { createRedisConnection } from "@/lib/platform/redis-options";

const queryRaw = jest.fn();
jest.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: (...a: unknown[]) => queryRaw(...a) } }));
let current: IORedis | null = null;
jest.mock("@/lib/agents/queue", () => ({ getRedisConnection: () => current }));

import { GET } from "@/app/api/health/route";

/** Answers PING, INFO (ioredis' ready check) and anything else with +OK. */
class FakeRedis {
  private server: net.Server | null = null;
  private sockets = new Set<net.Socket>();
  port = 0;

  async start(port = 0): Promise<void> {
    this.server = net.createServer((socket) => {
      this.sockets.add(socket);
      socket.on("close", () => this.sockets.delete(socket));
      socket.on("error", () => {});
      socket.on("data", (buf) => {
        // Each RESP array is "*N\r\n$len\r\nCMD\r\n..."; answer one reply per array.
        const commands = buf.toString().split("*").filter(Boolean);
        for (const raw of commands) {
          const cmd = (raw.split("\r\n")[2] ?? "").toUpperCase();
          if (cmd === "PING") socket.write("+PONG\r\n");
          else if (cmd === "INFO") {
            const body = "# Server\r\nredis_version:7.2.0\r\nloading:0\r\n";
            socket.write(`$${Buffer.byteLength(body)}\r\n${body}\r\n`);
          } else socket.write("+OK\r\n");
        }
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(port, "127.0.0.1", resolve));
    this.port = (this.server!.address() as net.AddressInfo).port;
  }

  async stop(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = null;
  }
}

async function waitFor(check: () => boolean, ms = 8_000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}

const env = process.env as Record<string, string | undefined>;
const saved = { ...env };
const fake = new FakeRedis();

beforeAll(async () => {
  await fake.start();
  env.REDIS_URL = `redis://127.0.0.1:${fake.port}`;
  env.NODE_ENV = "production";
  queryRaw.mockResolvedValue([{ "?column?": 1 }]);
});

afterAll(async () => {
  current?.disconnect();
  await fake.stop().catch(() => {});
  Object.assign(env, saved);
});

it("reconnects after a long outage and health goes 200 → 503 → 200", async () => {
  // Fast backoff for the test; same shape as production (never null, capped).
  const conn = createRedisConnection("producer", env.REDIS_URL!, { stepMs: 20, capMs: 60 });
  current = conn;
  const retries: number[] = [];
  conn.on("reconnecting", (delay: number) => retries.push(delay));

  expect((await GET()).status).toBe(200);
  expect(conn.status).toBe("ready");

  await fake.stop();
  await waitFor(() => conn.status !== "ready");

  // Far more than the 3 tries the old strategy allowed, and still trying.
  await waitFor(() => retries.length >= 10);
  expect(conn.status).not.toBe("end");

  const down = await GET();
  expect(down.status).toBe(503);
  expect((await down.json()).redis).toBe("fail");

  await fake.start(fake.port);
  await waitFor(() => conn.status === "ready");

  const up = await GET();
  expect(up.status).toBe(200);
  expect((await up.json()).redis).toBe("ok");
}, 20_000);

it("producer commands fail fast while Redis is down instead of queueing (O2)", async () => {
  const conn = createRedisConnection("producer", env.REDIS_URL!, { stepMs: 20, capMs: 60 });
  await conn.connect();
  await fake.stop();
  await waitFor(() => conn.status !== "ready");
  const started = Date.now();
  await expect(conn.ping()).rejects.toThrow();
  expect(Date.now() - started).toBeLessThan(500);
  conn.disconnect();
  await fake.start(fake.port);
}, 20_000);

it("worker commands wait for Redis and complete once it is back", async () => {
  const conn = createRedisConnection("worker", env.REDIS_URL!, { stepMs: 20, capMs: 60 });
  await conn.connect();
  await fake.stop();
  await waitFor(() => conn.status !== "ready");
  const pong = conn.ping();
  await new Promise((r) => setTimeout(r, 300));
  await fake.start(fake.port);
  await expect(pong).resolves.toBe("PONG");
  conn.disconnect();
}, 20_000);
