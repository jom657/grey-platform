import { buildEmailTaskEmbed } from "../discord-formatters";

describe("buildEmailTaskEmbed", () => {
  const baseInput = {
    projectName: "Garage Service Door LLC",
    taskTitle: "Investigate water leak at showroom front display",
    taskDescription: "Bob reported water dripping near the front display.",
    requestCategory: "BUG" as const,
    priority: "HIGH" as const,
    sourceFromEmail: "bob@garageservicedoor.com",
    taskUrl: "https://magnetos.app/projects/proj-1/tasks/task-1",
    createdAt: new Date("2026-05-30T14:00:00Z"),
  };

  it("builds an embed with title, description, fields, and url", () => {
    const embed = buildEmailTaskEmbed(baseInput);
    expect(embed.title).toBe("📧 New email task — Garage Service Door LLC");
    expect(embed.description).toContain("Investigate water leak");
    expect(embed.description).toContain("Bob reported water dripping");
    expect(embed.url).toBe(baseInput.taskUrl);
    expect(embed.timestamp).toBe("2026-05-30T14:00:00.000Z");
    expect(embed.footer?.text).toContain("Email Tasks");

    const fieldsByName = Object.fromEntries(
      (embed.fields ?? []).map((f) => [f.name, f.value]),
    );
    expect(fieldsByName.Category).toContain("BUG");
    expect(fieldsByName.Priority).toContain("HIGH");
    expect(fieldsByName.From).toBe("bob@garageservicedoor.com");
  });

  it("colors URGENT red", () => {
    const embed = buildEmailTaskEmbed({ ...baseInput, priority: "URGENT" });
    expect(embed.color).toBe(0xed4245);
  });

  it("colors HIGH orange", () => {
    const embed = buildEmailTaskEmbed({ ...baseInput, priority: "HIGH" });
    expect(embed.color).toBe(0xf59e0b);
  });

  it("colors MEDIUM blue", () => {
    const embed = buildEmailTaskEmbed({ ...baseInput, priority: "MEDIUM" });
    expect(embed.color).toBe(0x3b82f6);
  });

  it("colors LOW gray", () => {
    const embed = buildEmailTaskEmbed({ ...baseInput, priority: "LOW" });
    expect(embed.color).toBe(0x9ca3af);
  });

  it("truncates long descriptions to 400 chars", () => {
    const long = "x".repeat(800);
    const embed = buildEmailTaskEmbed({ ...baseInput, taskDescription: long });
    // description = "**<title>**\n\n<excerpt>" — excerpt portion bounded
    expect(embed.description!.length).toBeLessThan(500);
    expect(embed.description!.endsWith("…")).toBe(true);
  });
});
