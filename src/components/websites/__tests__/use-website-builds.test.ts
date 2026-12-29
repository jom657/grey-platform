/**
 * @jest-environment node
 */
// How the list keeps up: a re-read when it opens and while a build works, a refusal, and its clock.
const listWebsiteBuilds = jest.fn();
jest.mock("@/actions/websites", () => ({ listWebsiteBuilds: (a: unknown) => listWebsiteBuilds(a) }));

import type { BuildSummary } from "@/lib/websites/read";
import { followBuilds } from "../use-website-builds";

const build = (over: Partial<BuildSummary> = {}): BuildSummary => ({
  id: "b1", title: "Site", clientName: "Ace", agencyName: "North Star", stage: null, running: false, updatedAt: "2026-12-29T00:00:00.000Z", ...over,
});
const idle = [build()];
const busy = [build({ running: true })];
const settle = () => jest.advanceTimersByTimeAsync(0);
const POLL_MS = 12_000;

beforeEach(() => {
  jest.useFakeTimers();
  listWebsiteBuilds.mockReset().mockResolvedValue(idle);
});
afterEach(() => jest.useRealTimers());

it("is read again when it opens, for the picked agency, and not on a timer while nothing works", async () => {
  const l = followBuilds([], "a1");
  l.open();
  await settle();
  expect(l.state()).toMatchObject({ rows: idle, refused: null });
  await jest.advanceTimersByTimeAsync(5 * POLL_MS);
  expect(listWebsiteBuilds.mock.calls).toEqual([[{ agencyId: "a1" }]]);
});

it("is read every 12 seconds while a build works, and no longer once it is done", async () => {
  listWebsiteBuilds.mockResolvedValue(busy);
  const l = followBuilds(busy, null);
  l.open();
  await jest.advanceTimersByTimeAsync(2 * POLL_MS);
  expect(listWebsiteBuilds).toHaveBeenCalledTimes(3);
  listWebsiteBuilds.mockResolvedValue(idle);
  await jest.advanceTimersByTimeAsync(3 * POLL_MS);
  expect(l.state().rows).toBe(idle);
  expect(listWebsiteBuilds).toHaveBeenCalledTimes(4);
});

it("keeps the rows and tries again when a read fails", async () => {
  listWebsiteBuilds.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(idle);
  const l = followBuilds(busy, null);
  l.open();
  await settle();
  expect(l.state()).toMatchObject({ rows: busy, refused: null });
  await jest.advanceTimersByTimeAsync(POLL_MS);
  expect(l.state().rows).toBe(idle);
});

it("clears the rows, says why and stops for good when the reader is refused", async () => {
  listWebsiteBuilds.mockResolvedValue({ error: "Not found." });
  const l = followBuilds(busy, null);
  l.open();
  await settle();
  expect(l.state()).toMatchObject({ rows: [], refused: "Not found." });
  expect(jest.getTimerCount()).toBe(0);
  await l.reload();
  await jest.advanceTimersByTimeAsync(5 * POLL_MS);
  expect(listWebsiteBuilds).toHaveBeenCalledTimes(1);
});

it("shows a build started meanwhile on a re-read, and drops an older answer that comes later", async () => {
  let slow!: (v: unknown) => void;
  listWebsiteBuilds.mockImplementationOnce(() => new Promise((ok) => (slow = ok)));
  const l = followBuilds([], null);
  l.open();
  await l.reload();
  expect(l.state().rows).toBe(idle);
  slow([]);
  await settle();
  expect(l.state().rows).toBe(idle);
});

it("moves its clock on every minute, and with every new answer", async () => {
  const l = followBuilds(idle, null);
  const heard = jest.fn();
  l.subscribe(heard);
  l.open();
  await settle();
  const start = l.state().now;
  heard.mockClear();
  await jest.advanceTimersByTimeAsync(60_000);
  expect(l.state().now).toBe(start + 60_000);
  expect(heard).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(5_000);
  await l.reload();
  expect(l.state().now).toBe(start + 65_000);
});

it("stops when the page is left, and a late answer changes nothing", async () => {
  let slow!: (v: unknown) => void;
  listWebsiteBuilds.mockImplementationOnce(() => new Promise((ok) => (slow = ok)));
  const l = followBuilds(busy, null);
  const close = l.open();
  close();
  expect(jest.getTimerCount()).toBe(0);
  slow(idle);
  await settle();
  await l.reload();
  expect(l.state().rows).toBe(busy);
  expect(listWebsiteBuilds).toHaveBeenCalledTimes(1);
});
