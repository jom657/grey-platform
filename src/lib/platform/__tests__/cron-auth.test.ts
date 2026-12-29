/** @jest-environment node */
// The addresses an outside timer may call: in production only with CRON_SECRET, never with a header
// anyone can send, and closed to everyone while no secret is set.
const sendDailyDigests = jest.fn(async () => ({ sent: 0, errors: 0 }));
const processEmailQueue = jest.fn(async () => ({ processed: 0, success: 0, failed: 0 }));
const tickAutomations = jest.fn(async () => ({}));
jest.mock("@/lib/notifications/email-queue", () => ({
  sendDailyDigests: () => sendDailyDigests(),
  sendWeeklyDigests: jest.fn(),
  processEmailQueue: () => processEmailQueue(),
}));
jest.mock("@/lib/automations/scheduler", () => ({ tickAutomations: () => tickAutomations() }));

import * as digest from "@/app/api/email/digest/route";
import * as send from "@/app/api/email/send/route";
import * as tick from "@/app/api/automations/tick/route";

const env = process.env;
const setEnv = (NODE_ENV: string, CRON_SECRET?: string) => {
  process.env = { ...env, NODE_ENV, CRON_SECRET } as NodeJS.ProcessEnv;
  if (CRON_SECRET === undefined) delete process.env.CRON_SECRET;
};
afterEach(() => {
  process.env = env;
  jest.clearAllMocks();
});

describe.each([
  ["/api/email/digest", digest, sendDailyDigests],
  ["/api/email/send", send, processEmailQueue],
  ["/api/automations/tick", tick, tickAutomations],
] as const)("%s", (path, route, work) => {
  const call = (method: "GET" | "POST", headers: Record<string, string> = {}) =>
    route[method](new Request(`http://x${path}`, { method, headers }));

  it.each([
    ["no header", "s3cret", {}],
    ["the wrong secret", "s3cret", { authorization: "Bearer nope" }],
    ["Vercel's cron header, which anyone can send", "s3cret", { "x-vercel-cron": "1" }],
    ["no secret set on the server", undefined, { authorization: "Bearer undefined" }],
    ["an empty secret on the server", "", { authorization: "Bearer " }],
  ])("401s in production with %s, doing nothing", async (_case, secret, headers) => {
    setEnv("production", secret);
    for (const method of ["GET", "POST"] as const) expect((await call(method, headers as Record<string, string>)).status).toBe(401);
    expect(work).not.toHaveBeenCalled();
  });

  it("runs in production with the secret", async () => {
    setEnv("production", "s3cret");
    expect((await call("GET", { authorization: "Bearer s3cret" })).status).toBe(200);
    expect(work).toHaveBeenCalledTimes(1);
  });
});
