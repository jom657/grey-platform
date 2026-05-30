import { notifyDiscord } from "../discord";

const originalFetch = global.fetch;
const originalEnv = process.env;

afterAll(() => {
  global.fetch = originalFetch;
  process.env = originalEnv;
});

beforeEach(() => {
  process.env = { ...originalEnv };
  delete process.env.DISCORD_WEBHOOK_EMAIL_TASKS;
  delete process.env.DISCORD_WEBHOOK_CLIENT_REQUESTS;
  delete process.env.DISCORD_WEBHOOK_WHATSAPP_TASKS;
});

describe("notifyDiscord", () => {
  it("silently no-ops when channel env var is missing", async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    await expect(notifyDiscord("email-tasks", { embeds: [] })).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("POSTs to the channel's webhook URL when configured", async () => {
    process.env.DISCORD_WEBHOOK_EMAIL_TASKS = "https://discord.com/api/webhooks/test-email";
    const fetchMock = jest
      .fn()
      .mockResolvedValue({ ok: true, status: 204 } as Response);
    global.fetch = fetchMock as unknown as typeof fetch;

    await notifyDiscord("email-tasks", { embeds: [{ title: "Hi" }] });

    expect(fetchMock).toHaveBeenCalledWith(
      "https://discord.com/api/webhooks/test-email",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ embeds: [{ title: "Hi" }] }),
      }),
    );
  });

  it("uses the right env var per channel", async () => {
    process.env.DISCORD_WEBHOOK_CLIENT_REQUESTS = "https://discord.com/api/webhooks/test-cr";
    const fetchMock = jest
      .fn()
      .mockResolvedValue({ ok: true, status: 204 } as Response);
    global.fetch = fetchMock as unknown as typeof fetch;

    await notifyDiscord("client-requests", { embeds: [] });

    expect(fetchMock).toHaveBeenCalledWith(
      "https://discord.com/api/webhooks/test-cr",
      expect.anything(),
    );
  });

  it("swallows fetch errors without throwing", async () => {
    process.env.DISCORD_WEBHOOK_EMAIL_TASKS = "https://discord.com/api/webhooks/test-email";
    const fetchMock = jest.fn().mockRejectedValue(new Error("network down"));
    global.fetch = fetchMock as unknown as typeof fetch;
    const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    await expect(notifyDiscord("email-tasks", { embeds: [] })).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it("swallows non-2xx responses without throwing", async () => {
    process.env.DISCORD_WEBHOOK_EMAIL_TASKS = "https://discord.com/api/webhooks/test-email";
    const fetchMock = jest
      .fn()
      .mockResolvedValue({ ok: false, status: 404, text: async () => "Not Found" } as Response);
    global.fetch = fetchMock as unknown as typeof fetch;
    const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    await expect(notifyDiscord("email-tasks", { embeds: [] })).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });
});
