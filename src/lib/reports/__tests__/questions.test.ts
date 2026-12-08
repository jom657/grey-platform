import { shortName } from "@/lib/reports/questions";

describe("shortName", () => {
  it("shortens names to first name and last initial", () => {
    expect(shortName("Sam Whitfield")).toBe("Sam W.");
    expect(shortName("  sam  whitfield ")).toBe("Sam W.");
    expect(shortName("Ana")).toBe("Ana");
    expect(shortName("🔧 Joe Smith")).toBe("Joe S.");
    expect(shortName("Mary Ann van der Berg")).toBe("Mary B.");
    expect(shortName("O'Neil d'Arcy")).toBe("O'Neil D.");
    expect(shortName(null)).toBe("New customer");
    expect(shortName("   ")).toBe("New customer");
    expect(shortName("🔧")).toBe("New customer");
    expect(shortName("A".repeat(60)).length).toBeLessThanOrEqual(40);
  });

  it("never keeps an email or phone number", () => {
    expect(shortName("sam@example.com")).not.toMatch(/@/);
    expect(shortName("+1 555 123 4567")).toBe("New customer");
  });
});
