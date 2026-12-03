import { createHmac } from "crypto";
import { appSecretProof, graphFetch, isMetaConfigured } from "@/lib/meta/graph";
import { MetaError, META_BROKEN, META_LIMIT_MESSAGE, META_PERMISSION_MESSAGE } from "@/lib/meta/errors";

const fetchMock = jest.fn();
global.fetch = fetchMock as unknown as typeof fetch;

const res = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

beforeEach(() => {
  jest.clearAllMocks();
  process.env.PLATFORM_META_APP_ID = "1";
  process.env.PLATFORM_META_APP_SECRET = "sec";
  delete process.env.META_GRAPH_VERSION;
});

test("GET puts access_token and appsecret_proof in the query", async () => {
  fetchMock.mockResolvedValue(res(200, { id: "me" }));
  await graphFetch("/me", { token: "tok" });
  const url = fetchMock.mock.calls[0][0] as string;
  expect(url.startsWith("https://graph.facebook.com/v24.0/me?")).toBe(true);
  expect(url).toContain("access_token=tok");
  expect(url).toContain(`appsecret_proof=${createHmac("sha256", "sec").update("tok").digest("hex")}`);
  expect(appSecretProof("tok")).toBe(createHmac("sha256", "sec").update("tok").digest("hex"));
});

test("POST sends a form body", async () => {
  fetchMock.mockResolvedValue(res(200, { video_id: "v" }));
  await graphFetch("/p1/video_reels", { token: "tok", method: "POST", params: { upload_phase: "start" } });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("https://graph.facebook.com/v24.0/p1/video_reels");
  expect(init.method).toBe("POST");
  const body = new URLSearchParams(init.body as string);
  expect(body.get("upload_phase")).toBe("start");
  expect(body.get("access_token")).toBe("tok");
  expect(body.get("appsecret_proof")).toBeTruthy();
});

const failWith = async (code: number, message = "boom") => {
  fetchMock.mockResolvedValue(res(400, { error: { code, message } }));
  return graphFetch("/me", { token: "tok" }).then(
    () => null,
    (e: unknown) => e as MetaError
  );
};

test("maps 190 to AUTH", async () => {
  const e = await failWith(190, "expired");
  expect(e).toBeInstanceOf(MetaError);
  expect(e).toMatchObject({ kind: "AUTH", code: 190, message: META_BROKEN });
});

test("maps 613 to LIMIT", async () => {
  expect(await failWith(613)).toMatchObject({ kind: "LIMIT", message: META_LIMIT_MESSAGE });
});

test("maps 200 to PERMISSION", async () => {
  expect(await failWith(200)).toMatchObject({ kind: "PERMISSION", message: META_PERMISSION_MESSAGE });
});

test("maps 100 to OTHER with Facebook said", async () => {
  expect(await failWith(100, "Invalid parameter")).toMatchObject({ kind: "OTHER", message: "Facebook said: Invalid parameter" });
});

test("isMetaConfigured is false without PLATFORM_META_APP_SECRET", () => {
  delete process.env.PLATFORM_META_APP_SECRET;
  expect(isMetaConfigured()).toBe(false);
});
