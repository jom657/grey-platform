/** @jest-environment node */
// A project's live WhatsApp messages: for an ADMIN or a team member of the project, asked again while open.
const auth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: () => auth() }));
const findUser = jest.fn();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { user: { findUnique: (a: unknown) => findUser(a) } } }));

import type { NextRequest } from "next/server";
import * as broadcaster from "@/lib/whatsapp/broadcaster";
import { GET } from "../route";

const PING_MS = 25_000;
const get = () => GET(new Request("http://x") as NextRequest, { params: Promise.resolve({ projectId: "p1" }) });
const text = (v: Uint8Array | undefined) => new TextDecoder().decode(v);
const member = { role: "MEMBER", isActive: true, projects: [{ id: "p1" }] };
const message = { id: "m1", senderName: "Pat", content: "Hi", timestamp: "", isTaskCreated: false };

const subscribe = jest.spyOn(broadcaster, "subscribeFeed");
const unsubscribe = jest.spyOn(broadcaster, "unsubscribeFeed");
/** The listener the route registered is the one it takes away. */
const expectLetGo = () => expect(unsubscribe).toHaveBeenCalledWith("p1", subscribe.mock.calls[0][1]);

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  auth.mockResolvedValue({ user: { id: "u1" } });
  findUser.mockResolvedValue(member);
});
afterEach(() => jest.useRealTimers());

it("401s signed out", async () => {
  auth.mockResolvedValue(null);
  expect((await get()).status).toBe(401);
});

it.each([
  ["a member of other projects", { ...member, projects: [] }],
  ["a manager who is not on the project", { role: "MANAGER", isActive: true, projects: [] }],
  ["a client linked to the project", { ...member, role: "CLIENT" }],
  ["an agency user", { ...member, role: "AGENCY" }],
  ["a switched-off member", { ...member, isActive: false }],
  ["a deleted user", null],
])("403s for %s, listening to nothing", async (_who, user) => {
  findUser.mockResolvedValue(user);
  expect((await get()).status).toBe(403);
  expect(subscribe).not.toHaveBeenCalled();
});

it.each([["a member of the project", member], ["an admin", { role: "ADMIN", isActive: true, projects: [] }]])(
  "streams the messages to %s and lets go when they leave",
  async (_who, user) => {
    findUser.mockResolvedValue(user);
    const reader = (await get()).body!.getReader();
    expect(text((await reader.read()).value)).toBe(": heartbeat\n\n");
    broadcaster.broadcastMessage("p1", message);
    expect(text((await reader.read()).value)).toBe(`data: ${JSON.stringify(message)}\n\n`);
    await jest.advanceTimersByTimeAsync(PING_MS);
    expect(text((await reader.read()).value)).toBe(": ping\n\n");
    await reader.cancel();
    expectLetGo();
    expect(jest.getTimerCount()).toBe(0);
  },
);

it.each([
  ["switched off", { ...member, isActive: false }],
  ["taken off the project", { ...member, projects: [] }],
  ["deleted", null],
])("closes at the next ping when the viewer is %s", async (_case, user) => {
  const reader = (await get()).body!.getReader();
  await reader.read();
  findUser.mockResolvedValue(user);
  await jest.advanceTimersByTimeAsync(PING_MS);
  await reader.read(); // the ping that asked
  expect((await reader.read()).done).toBe(true);
  expectLetGo();
});
