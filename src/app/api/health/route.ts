import { NextResponse } from "next/server";
import { redisConfigured, redisMissingInProduction } from "@/lib/platform/redis-config";

export const dynamic = "force-dynamic";

const CHECK_TIMEOUT_MS = 2_000;

type Status = "ok" | "fail" | "skipped";

async function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), CHECK_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function checkDb(): Promise<Status> {
  try {
    const { prisma } = await import("@/lib/prisma");
    await withTimeout(prisma.$queryRaw`SELECT 1`);
    return "ok";
  } catch {
    return "fail";
  }
}

async function checkRedis(): Promise<Status> {
  if (!redisConfigured()) return redisMissingInProduction() ? "fail" : "skipped";
  try {
    const { getRedisConnection } = await import("@/lib/agents/queue");
    const redis = getRedisConnection();
    if (redis.status === "wait") await withTimeout(redis.connect());
    await withTimeout(redis.ping());
    return "ok";
  } catch {
    return "fail";
  }
}

// Public on purpose (Railway healthcheck, uptime monitors): ok/fail per
// dependency only, never error text or connection details.
export async function GET() {
  const [db, redis] = await Promise.all([checkDb(), checkRedis()]);
  const healthy = db === "ok" && redis !== "fail";
  return NextResponse.json({ ok: healthy, db, redis }, { status: healthy ? 200 : 503 });
}
