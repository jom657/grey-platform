import { checkInboxApiToken } from "../auth";

describe("checkInboxApiToken", () => {
  const ORIGINAL_ENV = process.env;

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it("returns 500 reason when INBOX_API_TOKEN is not set", () => {
    delete process.env.INBOX_API_TOKEN;
    const req = new Request("http://localhost/api/inbox/tasks", {
      headers: { authorization: "Bearer anything" },
    });
    expect(checkInboxApiToken(req)).toEqual({
      ok: false,
      status: 500,
      reason: "INBOX_API_TOKEN not configured",
    });
  });

  it("returns 401 when authorization header is missing", () => {
    process.env.INBOX_API_TOKEN = "secret-token";
    const req = new Request("http://localhost/api/inbox/tasks");
    expect(checkInboxApiToken(req)).toEqual({
      ok: false,
      status: 401,
      reason: "Missing bearer token",
    });
  });

  it("returns 401 when bearer token is wrong", () => {
    process.env.INBOX_API_TOKEN = "secret-token";
    const req = new Request("http://localhost/api/inbox/tasks", {
      headers: { authorization: "Bearer wrong-token" },
    });
    expect(checkInboxApiToken(req)).toEqual({
      ok: false,
      status: 401,
      reason: "Invalid bearer token",
    });
  });

  it("returns ok=true when bearer token matches", () => {
    process.env.INBOX_API_TOKEN = "secret-token";
    const req = new Request("http://localhost/api/inbox/tasks", {
      headers: { authorization: "Bearer secret-token" },
    });
    expect(checkInboxApiToken(req)).toEqual({ ok: true });
  });
});
