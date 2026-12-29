/** @jest-environment node */
// The production build loads this module twice: once for pages and their actions, once for API routes
// and background work. A message sent from a page has to reach the live feed, which is an API route.
import type * as Broadcaster from "../broadcaster";

const copy = () => {
  let m!: typeof Broadcaster;
  jest.isolateModules(() => (m = jest.requireActual("../broadcaster")));
  return m;
};

it("reaches a feed opened through the other copy of the module, until it stops listening", () => {
  const [route, page] = [copy(), copy()];
  expect(route).not.toBe(page);
  const feed = { enqueue: jest.fn() };
  const message = { id: "m1", senderName: "Pat", content: "Hi", timestamp: "", isTaskCreated: false };
  route.subscribeFeed("p1", feed);
  page.broadcastMessage("p1", message);
  page.broadcastMessage("other", message);
  expect(feed.enqueue).toHaveBeenCalledTimes(1);
  expect(new TextDecoder().decode(feed.enqueue.mock.calls[0][0])).toBe(`data: ${JSON.stringify(message)}\n\n`);
  route.unsubscribeFeed("p1", feed);
  page.broadcastMessage("p1", message);
  expect(feed.enqueue).toHaveBeenCalledTimes(1);
});
