import { withKeyedLock } from "@/lib/provisioning/lock";

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

it("serializes work sharing a key, runs different keys concurrently", async () => {
  const events: string[] = [];
  const job = (label: string, ms: number) => async () => {
    events.push(`${label}:start`);
    await tick(ms);
    events.push(`${label}:end`);
    return label;
  };

  await Promise.all([
    withKeyedLock("A", job("a1", 20)),
    withKeyedLock("A", job("a2", 1)),
    withKeyedLock("B", job("b1", 1)),
  ]);

  // Same key: a1 must fully finish before a2 begins (no interleave → no race).
  expect(events.indexOf("a1:end")).toBeLessThan(events.indexOf("a2:start"));
  // Different key: b1 is free to overlap a1 rather than waiting behind it.
  expect(events.indexOf("b1:start")).toBeLessThan(events.indexOf("a1:end"));
});

it("a failing job does not wedge later work on the same key", async () => {
  const boom = withKeyedLock("K", async () => {
    throw new Error("nope");
  });
  await expect(boom).rejects.toThrow("nope");

  // The queue recovers — the next job on the same key still runs.
  await expect(withKeyedLock("K", async () => "ok")).resolves.toBe("ok");
});

it("propagates the job's resolved value to the caller", async () => {
  await expect(withKeyedLock("V", async () => 42)).resolves.toBe(42);
});
