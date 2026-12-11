/**
 * @jest-environment node
 */
import { askEngine } from "../ai-answers";

const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as never;
  process.env.DATAFORSEO_LOGIN = "x";
  process.env.DATAFORSEO_PASSWORD = "y";
});
const respond = (result: unknown, task: Record<string, unknown> = {}) =>
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ cost: 0.004, tasks: [{ status_code: 20000, result: result === undefined ? null : [result], ...task }] }) });
const call = () => ({ url: fetchMock.mock.calls[0][0] as string, body: JSON.parse(fetchMock.mock.calls[0][1].body) });

it("ChatGPT: web search on, sources, search results, brand entities and local businesses", async () => {
  respond({
    model: "gpt-4o",
    markdown: "Try **Acme Roofing**.",
    sources: [{ type: "chat_gpt_source", url: "https://www.yelp.com/x", domain: "www.yelp.com", title: "Yelp" }],
    search_results: [{ url: "https://acme.com/", domain: "acme.com", title: "Acme" }],
    brand_entities: [{ title: "Acme Roofing", urls: [{ url: "https://acme.com", domain: "acme.com" }] }],
    items: [
      { type: "chat_gpt_text", markdown: "x", sources: [{ url: "https://bbb.org/a" }], brand_entities: [] },
      { type: "chat_gpt_local_businesses", items: [{ title: "Bolt Roofing", url: "https://boltroof.com/" }] },
    ],
  });
  const a = await askEngine("chatgpt", "best roofer in Austin?");
  expect(call().url).toBe("https://api.dataforseo.com/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced");
  expect(call().body).toEqual([{ keyword: "best roofer in Austin?", location_code: 2840, language_code: "en", force_web_search: true }]);
  expect(a.text).toBe("Try **Acme Roofing**.");
  expect(a.links.map((l) => l.domain)).toEqual(["www.yelp.com", "acme.com", "bbb.org"]);
  expect(a.entities).toEqual([
    { title: "Acme Roofing", domains: ["acme.com"] },
    { title: "Bolt Roofing", domains: ["boltroof.com"] },
  ]);
  expect(a.cost).toBe(0.004);
  expect(a).not.toHaveProperty("model");
  expect(JSON.stringify(a)).not.toMatch(/gpt-4o/);
});

it("Gemini: markdown and sources", async () => {
  respond({ model: "Fast", markdown: "Gemini says", sources: [{ url: "https://angi.com/x", domain: "angi.com" }], items: [{ type: "gemini_text", sources: [{ url: "https://houzz.com/y" }] }] });
  const a = await askEngine("gemini", "q");
  expect(call().url).toContain("/v3/ai_optimization/gemini/llm_scraper/live/advanced");
  expect(call().body).toEqual([{ keyword: "q", location_code: 2840, language_code: "en" }]);
  expect(a).toEqual({ text: "Gemini says", links: [{ url: "https://angi.com/x", domain: "angi.com", title: null }, { url: "https://houzz.com/y", domain: "houzz.com", title: null }], entities: [], cost: 0.004 });
});

it("AI Mode: overview markdown and nested references", async () => {
  respond({
    items: [
      {
        type: "ai_overview",
        markdown: "Overview text",
        items: [{ type: "ai_overview_element", references: [{ url: "https://acme.com/r", domain: "acme.com", title: "Acme" }] }],
        references: [{ url: "https://yelp.com/z", domain: "yelp.com" }],
      },
    ],
  });
  const a = await askEngine("ai_mode", "q");
  expect(call().url).toContain("/v3/serp/google/ai_mode/live/advanced");
  expect(call().body).toEqual([{ keyword: "q", location_code: 2840, language_code: "en", device: "desktop" }]);
  expect(a.text).toBe("Overview text");
  expect(a.links.map((l) => l.domain).sort()).toEqual(["acme.com", "yelp.com"]);
});

it("AI Mode with no overview is an empty answer, not an error", async () => {
  respond({ items: [{ type: "organic" }] });
  expect(await askEngine("ai_mode", "q")).toEqual({ text: "", links: [], entities: [], cost: 0.004 });
});

it("a task error or a missing result throws", async () => {
  respond(undefined, { status_code: 40501, status_message: "Invalid Field" });
  await expect(askEngine("gemini", "q")).rejects.toThrow(/40501/);
  fetchMock.mockReset();
  respond(undefined);
  await expect(askEngine("chatgpt", "q")).rejects.toThrow(/no result/);
});
