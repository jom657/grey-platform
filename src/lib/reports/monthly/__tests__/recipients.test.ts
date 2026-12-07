jest.mock("@/lib/agencies/recipients", () => ({ findBlockedRecipients: jest.fn(async () => new Set<string>()) }));

import { dedupeRecipients, filterBlockedRecipients, reportEmailRecipients } from "../recipients";

const blocking = (...emails: string[]) => jest.fn(async () => new Set(emails.map((e) => e.toLowerCase())));

describe("monthly report recipients (send dialog = send)", () => {
  it("trims, drops blanks and repeats (case-insensitive), contact first", () => {
    expect(dedupeRecipients(" Owner@x.com ", ["owner@X.com", " ", "a@x.com", "A@x.com", "b@x.com"])).toEqual({ contact: "Owner@x.com", cc: ["a@x.com", "b@x.com"] });
    expect(dedupeRecipients(null, ["a@x.com"])).toEqual({ contact: null, cc: ["a@x.com"] });
  });

  it("filters blocked cc and flags a blocked contact", async () => {
    const r = dedupeRecipients("o@x.com", ["a@x.com", "B@x.com"]);
    expect(await filterBlockedRecipients("A", r, blocking("b@x.com"))).toEqual({ contact: "o@x.com", cc: ["a@x.com"], contactBlocked: false });
    expect((await filterBlockedRecipients("A", r, blocking("O@x.com"))).contactBlocked).toBe(true);
  });

  it("the dialog list matches what is sent: deduped and without blocked addresses", async () => {
    const find = blocking("b@x.com");
    expect(await reportEmailRecipients("A", { contactEmail: "o@x.com", ccEmails: ["o@x.com", "a@x.com", "b@x.com", "a@x.com"] }, find)).toEqual(["o@x.com", "a@x.com"]);
    expect(find).toHaveBeenCalledWith(["o@x.com", "a@x.com", "b@x.com"], "A");
  });

  it("no contact or a blocked contact: nobody (the email can't go)", async () => {
    expect(await reportEmailRecipients("A", { contactEmail: "  ", ccEmails: ["a@x.com"] })).toEqual([]);
    expect(await reportEmailRecipients("A", { contactEmail: "o@x.com", ccEmails: [] }, blocking("o@x.com"))).toEqual([]);
  });

  it("a failed check falls back to the cleaned list", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const find = jest.fn(async () => { throw new Error("db down"); });
    expect(await reportEmailRecipients("A", { contactEmail: "o@x.com", ccEmails: ["a@x.com", "A@x.com"] }, find)).toEqual(["o@x.com", "a@x.com"]);
    spy.mockRestore();
  });
});
