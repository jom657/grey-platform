import { buildQuestions, cityFromAddress } from "@/lib/ai-visibility/questions";

const brain = (serviceList?: string[], serviceAreas?: string[]) => ({ serviceList, serviceAreas });

it("walks services x cities round-robin and alternates the two templates", () => {
  const q = buildQuestions({ brain: brain(["Roof repair", "Gutters"], ["Austin, TX", "Round Rock, TX"]), serviceArea: null, address: null });
  expect(q.map((x) => [x.service, x.city])).toEqual([
    ["Roof repair", "Austin, TX"],
    ["Gutters", "Austin, TX"],
    ["Roof repair", "Round Rock, TX"],
    ["Gutters", "Round Rock, TX"],
  ]);
  expect(q[0].text).toBe("Who's the best company for roof repair in Austin, TX?");
  expect(q[1].text).toBe("Can you recommend someone for gutters near Austin, TX?");
});

it("stops at 10 and dedupes case-insensitively", () => {
  const q = buildQuestions({
    brain: brain(["A1", "B1", "C1", "a1", "D1", "E1", "F1"], ["X", "Y", "Z"]),
    serviceArea: null,
    address: null,
  });
  expect(q).toHaveLength(10);
  expect(new Set(q.map((x) => x.text.toLowerCase())).size).toBe(10);
  expect(q.filter((x) => x.service.toLowerCase() === "a1")).toHaveLength(2);
});

it("falls back to serviceArea, then the address city", () => {
  expect(buildQuestions({ brain: brain(["Roof repair"]), serviceArea: "Austin; Round Rock", address: null }).map((x) => x.city)).toEqual(["Austin", "Round Rock"]);
  expect(buildQuestions({ brain: brain(["Roof repair"]), serviceArea: null, address: "12 Main St, Austin, TX 78701" }).map((x) => x.city)).toEqual(["Austin, TX"]);
});

it("uses the no-city templates when there is no city", () => {
  const q = buildQuestions({ brain: brain(["Roof repair", "Gutters"]), serviceArea: null, address: null });
  expect(q.map((x) => x.text)).toEqual(["Who's the best company for roof repair near me?", "Can you recommend a good company for gutters?"]);
  expect(q.every((x) => x.city === null)).toBe(true);
});

it("no services means no questions", () => {
  expect(buildQuestions({ brain: null, serviceArea: "Austin", address: null })).toEqual([]);
  expect(buildQuestions({ brain: brain([], ["Austin"]), serviceArea: null, address: null })).toEqual([]);
  expect(buildQuestions({ brain: { serviceList: "nope" }, serviceArea: null, address: null })).toEqual([]);
});

it("cityFromAddress", () => {
  expect(cityFromAddress("12 Main St, Austin, TX 78701")).toBe("Austin, TX");
  expect(cityFromAddress("12 Main St, Austin, TX 78701, USA")).toBe("Austin, TX");
  expect(cityFromAddress("Austin")).toBeNull();
  expect(cityFromAddress("")).toBeNull();
});
