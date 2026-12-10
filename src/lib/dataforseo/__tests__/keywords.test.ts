/**
 * @jest-environment node
 */
import { searchVolume, relatedKeywords } from "../keywords";

const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as never;
  process.env.DATAFORSEO_LOGIN = "x";
  process.env.DATAFORSEO_PASSWORD = "y";
});
const fetchJson = (json: unknown) => fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => json });
const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body);
const A = { keywords: ["a"], locationName: "United States", languageCode: "en" };

describe("searchVolume", () => {
  it("posts keywords, location and language and returns rows and cost", async () => {
    fetchJson({ cost: 0.075, tasks: [{ status_code: 20000, result: [{ keyword: "roof repair", search_volume: 1900, cpc: 12.4, competition: 0.31, competition_level: "LOW", monthly_searches: [{ year: 2026, month: 11, search_volume: 1600 }] }] }] });
    expect(await searchVolume({ keywords: ["roof repair"], locationName: "Austin,Texas,United States", languageCode: "en" })).toEqual({
      costUsd: 0.075,
      rows: [{ keyword: "roof repair", searchVolume: 1900, cpc: 12.4, competition: 0.31, competitionLevel: "LOW", monthly: [{ month: "2026-11", volume: 1600 }] }],
    });
    expect(sentBody()).toEqual([{ keywords: ["roof repair"], location_name: "Austin,Texas,United States", language_code: "en" }]);
  });
  it("a task-level error throws", async () => {
    fetchJson({ cost: 0, tasks: [{ status_code: 40501, status_message: "Invalid Field" }] });
    await expect(searchVolume(A)).rejects.toThrow(/40501/);
  });
  it("no cost in the response gives null", async () => {
    fetchJson({ tasks: [{ status_code: 20000, result: [] }] });
    expect(await searchVolume(A)).toEqual({ rows: [], costUsd: null });
  });
  it("passes the abort signal to fetch", async () => {
    fetchJson({ tasks: [{ status_code: 20000, result: [] }] });
    const signal = AbortSignal.timeout(1000);
    await searchVolume({ ...A, signal });
    expect(fetchMock.mock.calls[0][1].signal).toBe(signal);
  });
});

describe("relatedKeywords", () => {
  it("reads keyword_data items", async () => {
    fetchJson({ cost: 0.0102, tasks: [{ status_code: 20000, result: [{ items: [{ keyword_data: { keyword: "roof leak", keyword_info: { search_volume: 500, cpc: 8, competition: 0.5, competition_level: "MEDIUM", monthly_searches: [] } } }, { keyword_data: null }] }] }] });
    const r = await relatedKeywords({ seed: "roofer", locationName: "United States", languageCode: "en", limit: 100 });
    expect(r).toEqual({ costUsd: 0.0102, rows: [{ keyword: "roof leak", searchVolume: 500, cpc: 8, competition: 0.5, competitionLevel: "MEDIUM", monthly: [] }] });
    expect(sentBody()).toEqual([{ keyword: "roofer", location_name: "United States", language_code: "en", depth: 1, limit: 100 }]);
  });
});
