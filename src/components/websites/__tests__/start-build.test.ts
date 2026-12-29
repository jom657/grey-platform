/**
 * @jest-environment node
 */
// What happens after "Start build", also when the dialog was closed before the answer came.
const createWebsiteBuild = jest.fn();
jest.mock("@/actions/websites", () => ({ createWebsiteBuild: (a: unknown) => createWebsiteBuild(a) }));
const toast = jest.fn();
jest.mock("sonner", () => ({ toast: { error: (m: string) => toast(m) } }));

import { startBuild } from "../start-build";

const dialog = (open: boolean) => ({ isOpen: () => open, go: jest.fn(), rereadList: jest.fn() });
beforeEach(() => {
  toast.mockClear();
  createWebsiteBuild.mockReset().mockResolvedValue({ buildId: "b1" });
});

it("goes to the new build", async () => {
  const d = dialog(true);
  expect(await startBuild("c1", d)).toBe(true);
  expect(createWebsiteBuild).toHaveBeenCalledWith({ clientAccountId: "c1" });
  expect(d.go).toHaveBeenCalledWith("b1");
  expect(d.rereadList).not.toHaveBeenCalled();
});

it("leaves someone who closed the dialog where they are, and reads the list again so the build is in it", async () => {
  const d = dialog(false);
  expect(await startBuild("c1", d)).toBe(true);
  expect(d.go).not.toHaveBeenCalled();
  expect(d.rereadList).toHaveBeenCalledTimes(1);
});

it("says why when it is refused", async () => {
  createWebsiteBuild.mockResolvedValue({ error: "Not found." });
  const d = dialog(true);
  expect(await startBuild("c1", d)).toBe(false);
  expect(toast).toHaveBeenCalledWith("Not found.");
  expect(d.go).not.toHaveBeenCalled();
});

it("reads the list again when no answer came, as the build may be there", async () => {
  createWebsiteBuild.mockRejectedValue(new Error("offline"));
  const d = dialog(true);
  expect(await startBuild("c1", d)).toBe(false);
  expect(toast).toHaveBeenCalledWith("Something went wrong. Please try again.");
  expect(d.rereadList).toHaveBeenCalledTimes(1);
});
