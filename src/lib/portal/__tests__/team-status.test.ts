import { teamStatusView } from "../team-status";

describe("teamStatusView", () => {
  it("labels each state; a never-joined REMOVED person is 'Invite expired'", () => {
    expect(teamStatusView({ status: "ACTIVE", everJoined: true }).label).toBe("Active");
    expect(teamStatusView({ status: "INVITED", everJoined: false }).label).toBe("Invited");
    expect(teamStatusView({ status: "REMOVED", everJoined: true }).label).toBe("Removed");
    expect(teamStatusView({ status: "REMOVED", everJoined: false }).label).toBe("Invite expired");
  });
});
