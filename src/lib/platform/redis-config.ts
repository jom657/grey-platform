// Redis is required in production (spec §7/§9): the inline worker fallbacks are
// a local-dev convenience, not a way to run. Health reports 503 when it is missing.

export function redisConfigured(): boolean {
  return Boolean(process.env.REDIS_URL?.trim());
}

export function redisMissingInProduction(): boolean {
  return process.env.NODE_ENV === "production" && !redisConfigured();
}
