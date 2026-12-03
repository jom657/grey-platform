jest.mock("@/lib/prisma", () => ({ __esModule: true, default: {} }));
jest.mock("@/lib/subprojects/create", () => ({ createSubproject: jest.fn() }));

import { pickColumn } from "@/lib/blog/board";

const cols = [
  { name: "To Do", position: 0 },
  { name: "In Review", position: 1 },
  { name: "Closed out", position: 2, isDone: true },
];

it("picks the review, done and first columns by name", () => {
  expect(pickColumn(cols, "review")?.name).toBe("In Review");
  expect(pickColumn(cols, "done")?.name).toBe("Closed out");
  expect(pickColumn(cols, "first")?.name).toBe("To Do");
});

it("falls back to the first column when there is no review column", () => {
  expect(pickColumn([{ name: "Backlog", position: 3 }, { name: "Doing", position: 1 }], "review")?.name).toBe("Doing");
});

it("returns null for done when no column means done", () => {
  expect(pickColumn([{ name: "To Do", position: 0 }], "done")).toBeNull();
});
