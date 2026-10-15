jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { clientAccount: { findUnique: jest.fn(), update: jest.fn() } },
}));
jest.mock("@/lib/onboarding/forms", () => ({ getProjectFormsData: jest.fn() }));
jest.mock("@/lib/agents/ingestion/extractors/url", () => ({ extractUrl: jest.fn() }));
jest.mock("@/lib/agents/system-defaults", () => ({
  getSystemDefaultLLM: jest.fn().mockResolvedValue({ provider: "anthropic", model: "m" }),
}));
const chat = jest.fn();
jest.mock("@/lib/agents/providers", () => ({ getProvider: jest.fn(async () => ({ chat })) }));
const runSidecarPrompt = jest.fn();
jest.mock("@/lib/agents/skills/sidecar", () => ({ runSidecarPrompt: (...a: unknown[]) => runSidecarPrompt(...a) }));

import prisma from "@/lib/prisma";
import { getProjectFormsData } from "@/lib/onboarding/forms";
import { extractUrl } from "@/lib/agents/ingestion/extractors/url";
import { renderBrainToMarkdown } from "@/lib/clients/brain";
import {
  buildServicesPrompt,
  findServicesWithAi,
  parseSidecarServices,
  parseServiceLines,
  readServiceList,
  saveServiceList,
  servicesFromOnboarding,
} from "@/lib/clients/service-list";

const db = prisma as unknown as { clientAccount: { findUnique: jest.Mock; update: jest.Mock } };
const forms = (fields: Record<string, unknown>) => ({
  groups: [{ steps: [{ fields: Object.entries(fields).map(([key, value]) => ({ key, label: key, type: "text", value })) }] }],
});

const ENV = { ...process.env };
afterEach(() => {
  process.env = { ...ENV };
});

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.CLAUDE_SIDECAR_URL;
  delete process.env.CLAUDE_SIDECAR_TOKEN;
  db.clientAccount.findUnique.mockResolvedValue({
    businessName: "Believe Plumbing",
    website: "believeplumbing.com",
    brain: { version: 1, core: { businessSnapshot: "Plumber in north Idaho" }, extended: {} },
    aiContext: "",
    project: { id: "p1" },
  });
});

describe("parseServiceLines", () => {
  it("splits lists, strips bullets and numbering, title-cases, dedupes", () => {
    expect(parseServiceLines("- water heater replacement\n2. Drain cleaning; drain cleaning, Repiping")).toEqual([
      "Water Heater Replacement",
      "Drain Cleaning",
      "Repiping",
    ]);
  });
  it("keeps acronyms and lowercases small words", () => {
    expect(parseServiceLines("UV water filter installation\nrepair and replacement of HVAC")).toEqual([
      "UV Water Filter Installation",
      "Repair and Replacement of HVAC",
    ]);
  });
  it("drops sentences so prose answers give nothing", () => {
    expect(parseServiceLines("We mostly do residential work all over the county and some commercial too")).toEqual([]);
  });
});

it("reads an empty list from a brain without one", () => {
  expect(readServiceList({ brain: { version: 1, core: {}, extended: {} }, aiContext: null })).toEqual([]);
});

it("saves the list into the brain and the aiContext mirror", async () => {
  const list = await saveServiceList("cla", ["Drain Cleaning", "Water Heater Replacement"], "manual");
  expect(list).toEqual(["Drain Cleaning", "Water Heater Replacement"]);
  const data = db.clientAccount.update.mock.calls[0][0].data;
  expect(data.brain.serviceList).toEqual(list);
  expect(data.brain.serviceListSource).toBe("manual");
  expect(data.brain.core.businessSnapshot).toBe("Plumber in north Idaho"); // rest kept
  expect(data.aiContext).toContain("## Services we perform\n\n- Drain Cleaning\n- Water Heater Replacement");
  expect(renderBrainToMarkdown(data.brain)).toBe(data.aiContext);
});

it("takes services only from the service questions of the onboarding form", async () => {
  (getProjectFormsData as jest.Mock).mockResolvedValue(
    forms({ localMoneyServices: "Water heaters, Drain cleaning", businessName: "Believe", serviceArea: "Dover, ID" })
  );
  expect(await servicesFromOnboarding("p1")).toEqual(["Water Heaters", "Drain Cleaning"]);
  expect(await servicesFromOnboarding(null)).toEqual([]);
});

describe("sidecar reply", () => {
  it("parses the JSON object, even in a code fence with prose around it", () => {
    expect(parseSidecarServices('Here you go:\n```json\n{"source": "website", "services": ["stamped concrete patios", "Driveways"]}\n```')).toEqual({
      source: "website",
      services: ["Stamped Concrete Patios", "Driveways"],
    });
    expect(parseSidecarServices('{"source":"x","services":["Retaining Walls"]}')?.source).toBe("ai");
    expect(parseSidecarServices("no json")).toBeNull();
    expect(parseSidecarServices('{"source":"website","services":[]}')).toBeNull();
  });
  it("prompt names the site and the business details, and asks for JSON only", () => {
    const p = buildServicesPrompt({ businessName: "Blue Ridge", website: "https://br.com", formText: "", about: "Concrete crew in Black Mountain" });
    expect(p).toContain("https://br.com");
    expect(p).toContain("Concrete crew in Black Mountain");
    expect(p).toContain("Reply with ONLY this JSON");
    expect(p).not.toContain("Onboarding answers");
  });
});

describe("findServicesWithAi via the sidecar", () => {
  beforeEach(() => {
    process.env.CLAUDE_SIDECAR_URL = "https://sidecar";
    process.env.CLAUDE_SIDECAR_TOKEN = "t";
    (getProjectFormsData as jest.Mock).mockResolvedValue(forms({}));
  });

  it("asks Claude once, saves with its source, never calls the System Default LLM", async () => {
    runSidecarPrompt.mockResolvedValue('{"source":"website","services":["Stamped Concrete Patios","Concrete Driveways"]}');
    const r = await findServicesWithAi("cla");
    expect(r).toEqual({ services: ["Stamped Concrete Patios", "Concrete Driveways"], source: "website" });
    expect(runSidecarPrompt).toHaveBeenCalledTimes(1);
    expect(runSidecarPrompt.mock.calls[0][0].prompt).toContain("https://believeplumbing.com");
    expect(chat).not.toHaveBeenCalled();
    expect(extractUrl).not.toHaveBeenCalled();
    expect(db.clientAccount.update.mock.calls[0][0].data.brain.serviceListSource).toBe("website");
  });

  it("still uses the onboarding form first, without Claude", async () => {
    (getProjectFormsData as jest.Mock).mockResolvedValue(forms({ webServices: "Repiping\nLeak Repair" }));
    expect((await findServicesWithAi("cla")).source).toBe("onboarding");
    expect(runSidecarPrompt).not.toHaveBeenCalled();
  });

  it("explains when Claude returns nothing usable", async () => {
    runSidecarPrompt.mockResolvedValue("I could not open the site.");
    await expect(findServicesWithAi("cla")).rejects.toThrow(/Enter them manually/);
    expect(db.clientAccount.update).not.toHaveBeenCalled();
  });
});

describe("findServicesWithAi without a sidecar (System Default LLM fallback)", () => {
  it("uses the onboarding form first, with no AI call", async () => {
    (getProjectFormsData as jest.Mock).mockResolvedValue(forms({ webServices: "Repiping\nLeak Repair" }));
    const r = await findServicesWithAi("cla");
    expect(r).toEqual({ services: ["Repiping", "Leak Repair"], source: "onboarding" });
    expect(chat).not.toHaveBeenCalled();
  });

  it("then reads the website", async () => {
    (getProjectFormsData as jest.Mock).mockResolvedValue(forms({}));
    (extractUrl as jest.Mock).mockResolvedValue("Whole house water filters. Water heater repair.");
    chat.mockResolvedValueOnce({ content: '["Whole House Water Filter Installation", "Water Heater Repair"]' });
    const r = await findServicesWithAi("cla");
    expect(extractUrl).toHaveBeenCalledWith("https://believeplumbing.com");
    expect(r).toEqual({ services: ["Whole House Water Filter Installation", "Water Heater Repair"], source: "website" });
  });

  it("falls back to AI from the business details", async () => {
    (getProjectFormsData as jest.Mock).mockResolvedValue(forms({}));
    (extractUrl as jest.Mock).mockRejectedValue(new Error("down"));
    chat.mockResolvedValueOnce({ content: '```json\n["Drain Cleaning"]\n```' });
    const r = await findServicesWithAi("cla");
    expect(r).toEqual({ services: ["Drain Cleaning"], source: "ai" });
    expect(chat.mock.calls[0][0].messages[0].content).toContain("Plumber in north Idaho");
  });

  it("throws when nothing usable comes back", async () => {
    (getProjectFormsData as jest.Mock).mockResolvedValue(forms({}));
    (extractUrl as jest.Mock).mockResolvedValue("");
    chat.mockResolvedValue({ content: "sorry" });
    await expect(findServicesWithAi("cla")).rejects.toThrow(/Enter them manually/);
  });
});
