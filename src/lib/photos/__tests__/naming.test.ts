import { slugify, locationSlug, allocateFilenames } from "@/lib/photos/naming";

describe("naming", () => {
  it("slugifies", () => {
    expect(slugify("Garage Door  Installation!")).toBe("garage-door-installation");
    expect(slugify("  Rise-Up  Garage Doors ")).toBe("rise-up-garage-doors");
  });

  it("builds a location slug", () => {
    expect(locationSlug("Valley Village", "CA")).toBe("valley-village-ca");
  });

  it("continues numbering per service+location and never collides in-run", () => {
    const existing = [
      "rise-up_garage-door-installation_plano-tx_01.jpg",
      "rise-up_garage-door-installation_plano-tx_07.jpg",
      "rise-up_spring-replacement_dallas-tx_02.jpg",
    ];
    const out = allocateFilenames(
      [
        { key: "a", service: "Garage Door Installation", city: "Plano", state: "TX" },
        { key: "b", service: "Garage Door Installation", city: "Plano", state: "TX" },
        { key: "c", service: "Spring Replacement", city: "Frisco", state: "TX" },
      ],
      "rise-up",
      existing
    );
    expect(out.get("a")).toBe("rise-up_garage-door-installation_plano-tx_08.jpg");
    expect(out.get("b")).toBe("rise-up_garage-door-installation_plano-tx_09.jpg");
    expect(out.get("c")).toBe("rise-up_spring-replacement_frisco-tx_01.jpg");
  });

  it("uses three digits past 99", () => {
    const out = allocateFilenames(
      [{ key: "a", service: "Repair", city: "Plano", state: "TX" }],
      "x",
      ["x_repair_plano-tx_99.jpg"]
    );
    expect(out.get("a")).toBe("x_repair_plano-tx_100.jpg");
  });
});
