import { redisMissingInProduction } from "@/lib/platform/redis-config";

const env = process.env as Record<string, string | undefined>;
const saved = { ...env };
afterEach(() => { Object.assign(env, saved); });

it("production without REDIS_URL is missing", () => {
  env.NODE_ENV = "production"; delete env.REDIS_URL;
  expect(redisMissingInProduction()).toBe(true);
});
it("production with REDIS_URL, or development without it, is fine", () => {
  env.NODE_ENV = "production"; env.REDIS_URL = "redis://x";
  expect(redisMissingInProduction()).toBe(false);
  env.NODE_ENV = "development"; delete env.REDIS_URL;
  expect(redisMissingInProduction()).toBe(false);
});
