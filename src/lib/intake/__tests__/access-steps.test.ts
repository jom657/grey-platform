import { intakeAccessSteps } from "@/lib/intake/access-steps";

const ENV = { ...process.env };
afterEach(() => {
  process.env = { ...ENV };
});

it("lists the four grants with the platform access address from the env", () => {
  process.env.PLATFORM_ACCESS_EMAIL = " access@platform.example ";
  const steps = intakeAccessSteps();
  expect(steps.map((s) => s.key)).toEqual(["gbp", "ga", "gsc", "ads"]);
  const text = JSON.stringify(steps);
  expect(text).toContain("access@platform.example as a Manager");
  expect(text).toContain("access@platform.example with Viewer access");
  expect(text).toContain("access@platform.example as a Restricted user");
  expect(text).toMatch(/accept the request/);
});

it("hides the steps when PLATFORM_ACCESS_EMAIL is unset", () => {
  delete process.env.PLATFORM_ACCESS_EMAIL;
  expect(intakeAccessSteps()).toEqual([]);
});

it("never names Magnet", () => {
  expect(JSON.stringify(intakeAccessSteps("a@b.example"))).not.toMatch(/magnet/i);
});
