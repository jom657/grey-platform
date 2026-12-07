/**
 * @jest-environment node
 */
import { LEAVE_MESSAGE, confirmLeave, hasUnsavedChanges, setUnsavedChanges } from "../unsaved-changes";

afterEach(() => setUnsavedChanges(false));

describe("unsaved changes guard (report editor ↔ client page tabs)", () => {
  it("nothing unsaved: leaving never asks", () => {
    const ask = jest.fn(() => false);
    expect(hasUnsavedChanges()).toBe(false);
    expect(confirmLeave(ask)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it("unsaved edits: asks with the leave message and stays when the user cancels", () => {
    setUnsavedChanges(true);
    const ask = jest.fn(() => false);
    expect(confirmLeave(ask)).toBe(false);
    expect(ask).toHaveBeenCalledWith(LEAVE_MESSAGE);
    expect(hasUnsavedChanges()).toBe(true);
  });

  it("unsaved edits: leaves when the user agrees", () => {
    setUnsavedChanges(true);
    expect(confirmLeave(() => true)).toBe(true);
  });

  it("after a save the flag clears and leaving no longer asks", () => {
    setUnsavedChanges(true);
    setUnsavedChanges(false);
    const ask = jest.fn(() => false);
    expect(confirmLeave(ask)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
});
