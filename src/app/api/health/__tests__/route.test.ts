const queryRaw = jest.fn();
jest.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: (...a: unknown[]) => queryRaw(...a) } }));
const ping = jest.fn();
const getRedisConnection = jest.fn(() => ({ status: "ready", ping }));
jest.mock("@/lib/agents/queue", () => ({ getRedisConnection: () => getRedisConnection() }));

import { GET } from "@/app/api/health/route";

const env = process.env as Record<string, string | undefined>;
const saved = { ...env };
beforeEach(() => {
  jest.clearAllMocks();
  queryRaw.mockResolvedValue([{ "?column?": 1 }]);
  ping.mockResolvedValue("PONG");
  env.REDIS_URL = "redis://r:6379";
  env.NODE_ENV = "test";
});
afterAll(() => { Object.assign(env, saved); });

it("200 when db and redis are up", async () => {
  const res = await GET();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, db: "ok", redis: "ok" });
});

it("503 when the db is down, without leaking the error", async () => {
  queryRaw.mockRejectedValue(new Error("postgres://user:secret@host/db refused"));
  const res = await GET();
  expect(res.status).toBe(503);
  expect(JSON.stringify(await res.json())).not.toMatch(/secret|postgres/);
});

it("503 when redis is down", async () => {
  ping.mockRejectedValue(new Error("ECONNREFUSED"));
  expect((await GET()).status).toBe(503);
});

it("503 in production without REDIS_URL, and never connects", async () => {
  delete env.REDIS_URL;
  env.NODE_ENV = "production";
  const res = await GET();
  expect(res.status).toBe(503);
  expect((await res.json()).redis).toBe("fail");
  expect(getRedisConnection).not.toHaveBeenCalled();
});

it("development without REDIS_URL skips redis and stays healthy", async () => {
  delete env.REDIS_URL;
  const res = await GET();
  expect(res.status).toBe(200);
  expect((await res.json()).redis).toBe("skipped");
  expect(getRedisConnection).not.toHaveBeenCalled();
});

it("503 within the 2s timeout when the db query never resolves", async () => {
  jest.useFakeTimers();
  try {
    queryRaw.mockReturnValue(new Promise(() => {}));
    const pending = GET();
    await jest.advanceTimersByTimeAsync(2_001);
    const res = await pending;
    expect(res.status).toBe(503);
    expect((await res.json()).db).toBe("fail");
  } finally {
    jest.useRealTimers();
  }
});

it("clears its timers after fast checks", async () => {
  jest.useFakeTimers();
  try {
    await GET();
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});
