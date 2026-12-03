import { heartbeat, heartbeatEnvName } from "@/lib/platform/heartbeat";

const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  (global as unknown as { fetch: unknown }).fetch = fetchMock;
  delete process.env.HEARTBEAT_URL_ANALYTICS_FETCH;
});

it("maps names to env vars", () => {
  expect(heartbeatEnvName("analytics-fetch")).toBe("HEARTBEAT_URL_ANALYTICS_FETCH");
});

it("no-ops when the url is unset", async () => {
  await heartbeat("analytics-fetch");
  expect(fetchMock).not.toHaveBeenCalled();
});

it("GETs the url with a timeout signal", async () => {
  process.env.HEARTBEAT_URL_ANALYTICS_FETCH = "https://hc-ping.com/abc";
  fetchMock.mockResolvedValue({ ok: true });
  await heartbeat("analytics-fetch");
  expect(fetchMock).toHaveBeenCalledWith("https://hc-ping.com/abc", expect.objectContaining({ method: "GET", signal: expect.anything() }));
});

it("swallows network errors", async () => {
  process.env.HEARTBEAT_URL_ANALYTICS_FETCH = "https://hc-ping.com/abc";
  fetchMock.mockRejectedValue(new Error("down"));
  await expect(heartbeat("analytics-fetch")).resolves.toBeUndefined();
});
