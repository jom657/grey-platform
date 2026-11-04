import { metaConnectErrorCode, metaConnectMessage } from "@/lib/meta/connect-messages";

test("unknown code falls back to failed text", () => {
  expect(metaConnectMessage("error", "<script>")).toBe(metaConnectMessage("error", "failed"));
});

test("pick status has its own text", () => {
  expect(metaConnectMessage("pick", null)).toMatch(/Pick the client's Page/);
});

test("no_pages explains the Page role", () => {
  expect(metaConnectMessage("error", "no_pages")).toMatch(/manages no Pages/);
});

test("NOT_CONFIGURED maps to not_configured", () => {
  expect(metaConnectErrorCode({ code: "NOT_CONFIGURED" })).toBe("not_configured");
  expect(metaConnectErrorCode(new Error("x"))).toBe("failed");
});
