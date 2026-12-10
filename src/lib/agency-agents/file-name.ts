/** An agent output file name: letters, numbers, dots, dashes and underscores, no "..". Chat runs store files by the same rule. No imports, so the local runner script can share it. */
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/

export function isAgentFileName(name: string): boolean {
  return FILE_NAME.test(name) && !name.includes('..')
}
