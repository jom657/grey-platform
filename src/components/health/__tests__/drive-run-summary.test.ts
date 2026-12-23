jest.mock("@/actions/onboarding-drive", () => ({ createMissingDriveFolders: jest.fn() }));
jest.mock("@/actions/onboarding-links", () => ({ findMatchingAccounts: jest.fn(), linkMatchingAccounts: jest.fn() }));
jest.mock("@/actions/onboarding-services", () => ({ setServiceUnused: jest.fn() }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

import { driveRunSummary } from "../AgencyOnboarding";

const failed = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Client ${i + 1}`, error: "Drive said no" }));

it("says how many folders were created", () => {
  expect(driveRunSummary({ created: 4, failed: [], stopped: null })).toEqual({ text: "Created 4 folders.", ok: true });
  expect(driveRunSummary({ created: 1, failed: [], stopped: null }).text).toBe("Created 1 folder.");
  expect(driveRunSummary({ created: 0, failed: [], stopped: null }).text).toBe("No client is missing a folder.");
});

it("names up to three clients it couldn't do, with the reason", () => {
  const r = driveRunSummary({ created: 2, failed: failed(5), stopped: null });
  expect(r.ok).toBe(false);
  expect(r.text).toBe("Created 2 folders. Couldn't create 5 (Client 1, Client 2, Client 3 and 2 more): Drive said no");
});

it("says why it stopped when the agency has no Drive login", () => {
  expect(driveRunSummary({ created: 0, failed: [], stopped: "No Drive account is connected" })).toEqual({
    text: "No folders created: No Drive account is connected",
    ok: false,
  });
  expect(driveRunSummary({ created: 3, failed: [], stopped: "The connection dropped." }).text).toBe(
    "Created 3 folders, then stopped: The connection dropped.",
  );
});
