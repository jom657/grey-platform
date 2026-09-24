/**
 * In-memory heartbeat for the node-cron scheduler so we can tell — from the app,
 * without shell access to Railway logs — whether the scheduler booted and each
 * job is actually firing. Single-Railway-instance deploy, so a module-level
 * store reflects the one running process. Resets on restart (that's the point:
 * `startedAt` tells you when the current process booted).
 */

export type JobBeat = {
  lastRunAt: string; // ISO
  ok: boolean;
  detail: string | null;
};

const globalForBeat = globalThis as unknown as {
  __schedBeat?: { startedAt: string | null; jobs: Record<string, JobBeat> };
};

const store =
  globalForBeat.__schedBeat ?? (globalForBeat.__schedBeat = { startedAt: null, jobs: {} });

export function markSchedulerStarted(): void {
  store.startedAt = new Date().toISOString();
}

export function recordBeat(job: string, ok: boolean, detail?: string): void {
  store.jobs[job] = { lastRunAt: new Date().toISOString(), ok, detail: detail ?? null };
}

export function getSchedulerHeartbeat(): {
  startedAt: string | null;
  jobs: Record<string, JobBeat>;
} {
  return { startedAt: store.startedAt, jobs: { ...store.jobs } };
}
