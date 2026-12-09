/**
 * @jest-environment node
 */
// The invite page: opening it never uses the invite (only clicking Join does),
// and an unknown or used link names nobody.
import { renderToStaticMarkup } from "react-dom/server";

jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("@/lib/agencies/invites", () => ({
  findOpenInvite: jest.fn(),
  claimAgencyInvite: jest.fn(),
}));

import { claimAgencyInvite, findOpenInvite } from "@/lib/agencies/invites";
import JoinPage from "../[token]/page";

const find = findOpenInvite as jest.Mock;
const claim = claimAgencyInvite as jest.Mock;

const render = async (token: string) => renderToStaticMarkup(await JoinPage({ params: Promise.resolve({ token }) }));

beforeEach(() => jest.clearAllMocks());

describe("/join/[token]", () => {
  it("GET /join/[token] does not claim", async () => {
    find.mockResolvedValue({ agencyName: "Kogan Digital" });
    const html = await render("tok");
    expect(find).toHaveBeenCalledWith("tok");
    expect(claim).not.toHaveBeenCalled();
    expect(html).toContain("Join Kogan Digital");
    expect(html).toContain(">Join<");
    expect(html).not.toMatch(/magnet/i);
    expect(html).not.toContain("info@team.marketing");
  });

  it("unknown token shows the inactive message and no agency name", async () => {
    find.mockResolvedValue(null);
    const html = await render("nope");
    expect(html).toContain("This invite is no longer active.");
    expect(html).not.toContain("Kogan");
    expect(html).not.toContain(">Join<");
    expect(claim).not.toHaveBeenCalled();
  });
});
