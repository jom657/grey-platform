// One page-wide "unsaved edits" flag, so links outside the report editor (the client page tabs) warn
// like the editor's own month chips. The editor sets it; any link checks it with confirmLeave().
// Module state lives once per browser tab (client bundles are singletons); the server never sets it.
export const LEAVE_MESSAGE = "You have unsaved changes. Leave anyway?";

let unsaved = false;

export function setUnsavedChanges(dirty: boolean): void {
  unsaved = dirty;
}

export function hasUnsavedChanges(): boolean {
  return unsaved;
}

/** True when the navigation may go ahead: nothing is unsaved, or the user chose to leave. */
export function confirmLeave(ask: (message: string) => boolean = (m) => window.confirm(m)): boolean {
  if (!unsaved) return true;
  return ask(LEAVE_MESSAGE);
}
