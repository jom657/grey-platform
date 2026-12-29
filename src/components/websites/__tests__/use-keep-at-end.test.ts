/**
 * @jest-environment node
 */
// Staying at the newest message, on a page laid out by hand: a panel above the chat (as on a phone), the
// messages, 16 px, then the message box that sticks to the bottom of a 600 px screen.
import { keepAtEnd, type ChatParts } from "../use-keep-at-end";

const SCREEN = 600;
const GAP = 16;

type Size = "panel" | "list" | "composer";

function layout() {
  const h = { panel: 44, list: 1000, composer: 69 };
  let onScroll = () => {};
  let resized: (entries: { target: unknown }[]) => void = () => {};
  const total = () => h.panel + h.list + GAP + h.composer;
  const clamp = (v: number) => Math.max(0, Math.min(v, total() - SCREEN));
  const page = {
    scrollTop: 0,
    addEventListener: (_: string, f: () => void) => void (onScroll = f),
    removeEventListener: () => void (onScroll = () => {}),
  };
  const endBottom = () => h.panel + h.list - page.scrollTop;
  const composerTop = () => Math.min(h.panel + h.list + GAP - page.scrollTop, SCREEN - h.composer);
  const end = {
    style: { scrollMarginBottom: "128px" }, // what a stylesheet might say
    getBoundingClientRect: () => ({ bottom: endBottom() }),
    scrollIntoView() {
      const over = endBottom() + parseFloat(end.style.scrollMarginBottom) - SCREEN;
      if (over > 0) page.scrollTop = clamp(page.scrollTop + over);
    },
  };
  const el = (name: Size) => ({ get offsetHeight() { return h[name]; }, getBoundingClientRect: () => ({ top: composerTop() }) });
  const parts = { panel: el("panel"), list: el("list"), composer: el("composer") };
  const stopped = jest.fn();
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    constructor(f: typeof resized) { resized = f; }
    observe() {}
    disconnect() { stopped(); }
  };
  const keeper = keepAtEnd({ page, end, ...parts } as unknown as ChatParts);
  /** Parts change size; the browser tells about it later, as it does. */
  const size = (next: Partial<typeof h>) => {
    Object.assign(h, next);
    page.scrollTop = clamp(page.scrollTop);
  };
  const tell = (...which: Size[]) => resized(which.map((w) => ({ target: parts[w] })));
  tell("panel", "list", "composer"); // a new observer reports everything once
  return {
    h, page, size, tell, keeper, stopped,
    scrolled: () => onScroll(),
    readerScrolls(by: number) { page.scrollTop = clamp(page.scrollTop + by); onScroll(); },
    /** Is the last message above the message box? */
    seen: () => endBottom() <= composerTop(),
  };
}
afterEach(() => delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver);

it("starts at the newest message and follows live text", () => {
  const c = layout();
  expect(c.seen()).toBe(true);
  c.size({ list: 1400 });
  expect(c.seen()).toBe(false);
  c.tell("list");
  expect(c.seen()).toBe(true);
});

it("keeps following when a second picture loads before the scroll to the first is reported", () => {
  const c = layout();
  c.size({ list: 1400 });
  c.tell("list");
  c.size({ list: 1800 });
  c.scrolled(); // of the first; the end is out of sight again, but nobody scrolled up
  c.tell("list");
  expect(c.seen()).toBe(true);
});

it("stops when the reader scrolls up, and follows again from the end", () => {
  const c = layout();
  c.readerScrolls(-60);
  const at = c.page.scrollTop;
  c.size({ list: 1400 });
  c.tell("list");
  expect(c.page.scrollTop).toBe(at);
  c.readerScrolls(100); // down, but not to the end
  c.size({ list: 1500 });
  c.tell("list");
  expect(c.seen()).toBe(false);
  c.readerScrolls(5000);
  c.size({ list: 1900 });
  c.tell("list");
  expect(c.seen()).toBe(true);
});

it("moves the last message up when the message box grows", () => {
  const c = layout();
  c.size({ composer: 217 });
  expect(c.seen()).toBe(false);
  c.tell("composer");
  expect(c.seen()).toBe(true);
  c.size({ composer: 69 });
  c.scrolled(); // the page got shorter, so the browser moved it up
  c.size({ list: 1400 });
  c.tell("list", "composer");
  expect(c.seen()).toBe(true);
});

it("leaves someone who opens the panel at it, and shows the last message again when it folds", () => {
  const c = layout();
  c.size({ list: 400 });
  c.tell("list");
  c.scrolled();
  c.size({ panel: 540 });
  c.tell("panel");
  expect(c.page.scrollTop).toBe(0);
  c.size({ panel: 44, list: 540 });
  c.tell("panel");
  expect(c.seen()).toBe(true);
});

it("goes to the end when asked, also after scrolling up", () => {
  const c = layout();
  c.readerScrolls(-500);
  c.keeper.toEnd();
  expect(c.seen()).toBe(true);
  c.size({ list: 1400 });
  c.tell("list");
  expect(c.seen()).toBe(true);
});

it("lets go when the page is left", () => {
  const c = layout();
  c.keeper.stop();
  expect(c.stopped).toHaveBeenCalled();
});
