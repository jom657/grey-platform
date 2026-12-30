/**
 * @jest-environment node
 */
// How a build on screen is followed: the event stream, the quiet re-read and which answers count.
const getWebsiteBuild = jest.fn();
jest.mock("@/actions/websites", () => ({ getWebsiteBuild: (id: string) => getWebsiteBuild(id) }));
jest.mock("sonner", () => ({ toast: { error: jest.fn() } }));

import type { BuildView, WebsiteMessageView } from "@/lib/websites/read";
import { followBuild } from "../use-website-build";

class FakeSource {
  static CLOSED = 2;
  static all: FakeSource[] = [];
  readyState = 1;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSource.all.push(this);
  }
  close() {
    this.readyState = FakeSource.CLOSED;
  }
  say(event: object) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
  /** The server refused the stream, so the browser gives up. */
  refuse() {
    this.readyState = FakeSource.CLOSED;
    this.onerror?.();
  }
}
const openSources = () => FakeSource.all.filter((s) => s.readyState !== FakeSource.CLOSED);
const last = () => FakeSource.all.at(-1)!;

const reply = (status: string, content = ""): WebsiteMessageView =>
  ({ id: "r1", role: "ASSISTANT", content, status, statusLines: [], error: null, files: [], usage: null, by: null }) as WebsiteMessageView;
const view = (over: Partial<BuildView> = {}): BuildView => ({
  id: "b1", title: "Site", clientName: "Ace", agencyName: "North Star", clientAccountId: "c1", stage: null, stagingUrl: null,
  running: false, updatedAt: "2026-12-29T00:00:00.000Z", messages: [], files: [], ...over,
});
const idle = view();
const busy = view({ running: true, messages: [reply("RUNNING")] });
const done = view({ stage: "brief", messages: [reply("DONE", "All set")] });

/** An answer the test gives when it wants to. */
function later() {
  let give!: (v: unknown) => void;
  getWebsiteBuild.mockImplementationOnce(() => new Promise((ok) => (give = ok)));
  return (v: unknown) => give(v);
}
const settle = () => jest.advanceTimersByTimeAsync(0);

beforeEach(() => {
  jest.useFakeTimers();
  FakeSource.all = [];
  getWebsiteBuild.mockReset().mockResolvedValue(busy);
  (globalThis as { EventSource?: unknown }).EventSource = FakeSource;
});
afterEach(() => {
  jest.useRealTimers();
  delete (globalThis as { EventSource?: unknown }).EventSource;
});

describe("a build at rest", () => {
  it("is read once when it opens, with no stream and no timer", async () => {
    getWebsiteBuild.mockResolvedValue(done);
    const b = followBuild(idle);
    const close = b.open();
    await settle();
    expect(b.state().view).toBe(done);
    expect(b.state().live).toBeNull();
    expect(FakeSource.all).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
    close();
  });
});

describe("a running build", () => {
  it("shows the stream's text, then the saved reply, and stops following", async () => {
    const b = followBuild(busy);
    b.open();
    await settle();
    expect(openSources().map((s) => s.url)).toEqual(["/api/websites/builds/b1/events"]);
    last().say({ type: "status", text: "Reading…" });
    last().say({ type: "text", text: "Hel" });
    last().say({ type: "text", text: "lo" });
    expect(b.state().live).toMatchObject({ statusLine: "Reading…", text: "Hello", ended: null });

    getWebsiteBuild.mockResolvedValue(done);
    last().say({ type: "done", messageId: "r1" });
    await settle();
    expect(b.state()).toEqual({ view: done, live: null, lost: false });
    expect(openSources()).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it("keeps the text so far when a re-read finds the same reply still going", async () => {
    const b = followBuild(busy);
    b.open();
    await settle();
    last().say({ type: "text", text: "Hello" });
    getWebsiteBuild.mockResolvedValue({ ...busy, stage: "brief" });
    await jest.advanceTimersByTimeAsync(12_000);
    expect(b.state().view.stage).toBe("brief");
    expect(b.state().live?.text).toBe("Hello");
    expect(FakeSource.all).toHaveLength(1);
  });

  it("ends by the re-read when the stream never says so", async () => {
    const b = followBuild(busy);
    b.open();
    await settle();
    getWebsiteBuild.mockResolvedValue(done);
    await jest.advanceTimersByTimeAsync(12_000);
    expect(b.state()).toMatchObject({ view: done, live: null });
    expect(openSources()).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it("keeps trying when the last re-read fails, so the spinner still ends", async () => {
    const b = followBuild(busy);
    b.open();
    await settle();
    getWebsiteBuild.mockRejectedValueOnce(new Error("offline"));
    last().say({ type: "done", messageId: "r1" });
    await settle();
    expect(b.state().live?.ended).toBe("done");
    getWebsiteBuild.mockResolvedValue(done);
    await jest.advanceTimersByTimeAsync(12_000);
    expect(b.state()).toMatchObject({ view: done, live: null });
  });

  it("connects again 3 seconds after a refused stream", async () => {
    const b = followBuild(busy);
    b.open();
    await settle();
    last().refuse();
    expect(openSources()).toHaveLength(0);
    await jest.advanceTimersByTimeAsync(3_000);
    expect(openSources()).toHaveLength(1);
    expect(FakeSource.all).toHaveLength(2);
  });

  it("stops for good when the build can't be read any more", async () => {
    const b = followBuild(busy);
    b.open();
    await settle();
    getWebsiteBuild.mockResolvedValue({ error: "Not found." });
    await jest.advanceTimersByTimeAsync(12_000);
    expect(b.state()).toMatchObject({ live: null, lost: true });
    expect(openSources()).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
    // Nothing on screen may look as if it still runs: no spinner, no Stop.
    expect(b.state().view.running).toBe(false);
    expect(b.state().view.messages).toEqual([{ ...reply("RUNNING"), status: null }]);

    // A send that was on its way doesn't start it again.
    await b.sent("r2");
    expect(b.state().live).toBeNull();
    expect(openSources()).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe("which answer counts", () => {
  it("drops an answer asked before the message was sent", async () => {
    const old = later();
    const b = followBuild(idle);
    b.open();
    const sent = b.sent("r1");
    await sent;
    expect(b.state().view).toBe(busy);
    old(idle);
    await settle();
    expect(b.state().view).toBe(busy);
    expect(b.state().live?.messageId).toBe("r1");
    expect(openSources()).toHaveLength(1);
  });

  it("drops an older answer that comes after a newer one", async () => {
    const b = followBuild(busy);
    b.open();
    await settle();
    const slow = later();
    await jest.advanceTimersByTimeAsync(12_000);
    getWebsiteBuild.mockResolvedValue(done);
    last().say({ type: "done", messageId: "r1" });
    await settle();
    slow(busy);
    await settle();
    expect(b.state()).toMatchObject({ view: done, live: null });
    expect(openSources()).toHaveLength(0);
  });

  it("follows a sent message even when the re-read after it fails", async () => {
    getWebsiteBuild.mockResolvedValueOnce(idle);
    const b = followBuild(idle);
    b.open();
    await settle();
    getWebsiteBuild.mockRejectedValueOnce(new Error("offline"));
    await b.sent("r1");
    expect(b.state().live).toMatchObject({ messageId: "r1", ended: null });
    getWebsiteBuild.mockResolvedValue(done);
    await jest.advanceTimersByTimeAsync(12_000);
    expect(b.state()).toMatchObject({ view: done, live: null });
  });
});

describe("leaving the page", () => {
  it("closes the stream and every timer, and a late answer changes nothing", async () => {
    const b = followBuild(busy);
    const close = b.open();
    await settle();
    const slow = later();
    await jest.advanceTimersByTimeAsync(12_000);
    close();
    expect(openSources()).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
    slow(done);
    await settle();
    expect(b.state().view).toBe(busy);
    expect(FakeSource.all).toHaveLength(1);
  });

  it("drops the wait after a refused stream too", async () => {
    const b = followBuild(busy);
    const close = b.open();
    await settle();
    last().refuse();
    close();
    expect(jest.getTimerCount()).toBe(0);
  });

  it("follows again when it is opened again", async () => {
    const b = followBuild(busy);
    b.open()();
    b.open();
    await settle();
    expect(openSources()).toHaveLength(1);
  });

  it("doesn't start following when a send ends after the page closed", async () => {
    const b = followBuild(idle);
    b.open()();
    await b.sent("r1");
    expect(FakeSource.all).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });
});
