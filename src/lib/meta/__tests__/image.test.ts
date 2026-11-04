jest.mock("@/lib/photos/drive", () => ({ fetchFullImage: jest.fn() }));

import { padToAspect } from "@/lib/meta/image";

test("padToAspect leaves 1:1 alone", () => {
  expect(padToAspect(1000, 1000)).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
});

test("pads a tall photo to 4:5", () => {
  const p = padToAspect(800, 2000);
  expect(p.left + p.right).toBe(800);
  expect(p.left).toBe(400);
  expect(p.top).toBe(0);
  expect(p.bottom).toBe(0);
});

test("pads a wide banner to 1.91:1", () => {
  const p = padToAspect(3000, 1000);
  expect(p.top + p.bottom).toBe(Math.ceil(3000 / 1.91) - 1000);
  expect(p.left + p.right).toBe(0);
  expect(p.bottom - p.top).toBeLessThanOrEqual(1);
});
