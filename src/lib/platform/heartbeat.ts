// Dead-man pings (Healthchecks.io style): a nightly job calls heartbeat("name")
// on success; the monitor alerts when the ping stops. Never throws.

const TIMEOUT_MS = 5_000;

export function heartbeatEnvName(name: string): string {
  return `HEARTBEAT_URL_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

export async function heartbeat(name: string): Promise<void> {
  try {
    const url = process.env[heartbeatEnvName(name)]?.trim();
    if (!url) return;
    await fetch(url, { method: "GET", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    // A failed ping must never break the job; the monitor will notice the gap.
  }
}
