import { accessSteps } from "../steps";
import { formatManagerId } from "../targets";
import type { AccessTarget } from "../types";

const targets: AccessTarget[] = [
  { item: "GBP", kind: "email", email: "r@agency.com", agencyLoginId: "L" },
  { item: "GSC", kind: "email", email: "r@agency.com", agencyLoginId: "L" },
  { item: "GA", kind: "email", email: "r@agency.com", agencyLoginId: "L" },
  { item: "ADS", kind: "email", email: "r@agency.com", agencyLoginId: "L" },
  { item: "ADS", kind: "manager", managerCustomerId: "1234567890" },
  { item: "WORDPRESS", kind: "email", email: "hello@agency.com" },
  { item: "GBP", kind: "waiting", agencyReason: "Connect your Google reporting login" },
];

test("no client-facing text contains platform names", () => {
  const text = targets.map((t) => { const s = accessSteps(t); return [s.title, ...s.steps, s.helpUrl ?? "", s.copyValue ?? ""].join(" "); }).join(" ");
  expect(text).not.toMatch(/magnet|reporting ceo|reporting\.ceo|team\.marketing/i);
  const name = process.env.PLATFORM_NAME;
  if (name) expect(text.toLowerCase()).not.toContain(name.toLowerCase());
});

test("manager id is formatted 123-456-7890", () => {
  expect(formatManagerId("1234567890")).toBe("123-456-7890");
  const s = accessSteps({ item: "ADS", kind: "manager", managerCustomerId: "1234567890" });
  expect(s.steps.join(" ")).toContain("123-456-7890");
  expect(s.copyValue).toBe("123-456-7890");
});

test("waiting rows carry no address", () => {
  const s = accessSteps({ item: "GBP", kind: "waiting", agencyReason: "Connect your Google reporting login" });
  expect(s).toEqual({ title: "Google Business Profile", steps: ["Your agency is still setting this up. We'll show the steps here."], helpUrl: null, copyValue: null });
});

test("titles and permission words", () => {
  const by = (i: number) => accessSteps(targets[i]);
  expect(by(0).steps.join(" ")).toContain("Manager");
  expect(by(1).steps.join(" ")).toContain("Restricted");
  expect(by(2).steps.join(" ")).toContain("Viewer");
  expect(by(3).steps.join(" ")).toContain("Read only");
  expect(by(5).steps.join(" ")).toContain("Editor");
  expect(by(5).title).toBe("WordPress website");
});
