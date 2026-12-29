/** @jest-environment node */
/** Live progress of one video run: a run's id only, never the channel of a website build or an agent chat. */
const rejectIfClient = jest.fn();
jest.mock("@/lib/role-guards", () => ({ rejectIfClient: () => rejectIfClient() }));

import * as broadcaster from "@/lib/agents/skills/run-broadcaster";
import { GET } from "../route";

const get = (runId: string) => GET(new Request("http://x"), { params: Promise.resolve({ runId }) });

beforeEach(() => rejectIfClient.mockResolvedValue({ ok: true, role: "MEMBER", userId: "u1" }));

it("streams a run's events", async () => {
  const reader = (await get("cmjq3x0a10000abcd")).body!.getReader();
  await reader.read(); // subscribed
  broadcaster.broadcastRunEvent("cmjq3x0a10000abcd", { type: "result" });
  expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: {"type":"result"}\n\n');
  await reader.cancel();
});

it("403s for a client", async () => {
  rejectIfClient.mockResolvedValue({ ok: false, error: "Forbidden" });
  expect((await get("r1")).status).toBe(403);
});

it.each(["website:x", "agent-chat:x", "website%3Ax", "agent-chat%3Ax", "", "r".repeat(65)])(
  "404s for %s, which is no run id, without subscribing",
  async (runId) => {
    const subscribe = jest.spyOn(broadcaster, "subscribeRun");
    const res = await get(runId);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
    expect(subscribe).not.toHaveBeenCalled();
  },
);
