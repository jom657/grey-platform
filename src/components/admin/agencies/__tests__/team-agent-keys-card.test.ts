/**
 * @jest-environment node
 */
// No jsdom here, so the dialog's lock is checked through the exported pure helper.
jest.mock("sonner", () => ({ toast: Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn() }) }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock("@/actions/team-agent-keys", () => ({ createTeamAgentKey: jest.fn(), revokeTeamAgentKey: jest.fn() }));

import { newKeyDialogLock } from "../TeamAgentKeysCard";

const event = () => ({ preventDefault: jest.fn() });

describe("newKeyDialogLock", () => {
  it("while a created key shows: outside click, Escape and the corner X do nothing; only Done closes", () => {
    const close = jest.fn();
    const lock = newKeyDialogLock(true, close);
    expect(lock.content.showCloseButton).toBe(false);
    for (const handler of [lock.content.onEscapeKeyDown, lock.content.onPointerDownOutside, lock.content.onInteractOutside]) {
      const e = event();
      handler(e as never);
      expect(e.preventDefault).toHaveBeenCalled();
    }
    lock.onOpenChange(false);
    expect(close).not.toHaveBeenCalled();
  });

  it("before a key is created the dialog closes the usual ways", () => {
    const close = jest.fn();
    const lock = newKeyDialogLock(false, close);
    expect(lock.content.showCloseButton).toBe(true);
    const e = event();
    lock.content.onEscapeKeyDown(e as never);
    expect(e.preventDefault).not.toHaveBeenCalled();
    lock.onOpenChange(false);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
