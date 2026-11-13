// Typed client for the read-only SEO Utils bridge on srv1176248
// (claude-sidecar/seo-utils-bridge). Runbook: docs/seo-utils-bridge-runbook.md.

import type { BridgeGridReport, BridgeGridSnapshot } from "./types";

export class SeoUtilsBridgeError extends Error {
  name = "SeoUtilsBridgeError";
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

export function seoUtilsConfigured(): boolean {
  return !!process.env.SEO_UTILS_BRIDGE_URL && !!process.env.SEO_UTILS_BRIDGE_TOKEN;
}

async function call<T>(path: string): Promise<T> {
  const base = process.env.SEO_UTILS_BRIDGE_URL?.replace(/\/+$/, "");
  const token = process.env.SEO_UTILS_BRIDGE_TOKEN;
  if (!base || !token) throw new SeoUtilsBridgeError("SEO Utils bridge is not configured", 503);
  const res = await fetch(`${base}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new SeoUtilsBridgeError(String(j.error ?? `SEO Utils bridge ${res.status}`), res.status);
  return j as T;
}

export async function fetchGridReports(): Promise<BridgeGridReport[]> {
  return (await call<{ reports: BridgeGridReport[] }>("/grid/reports")).reports;
}

export function fetchGridSnapshots(
  after: number,
  limit = 10
): Promise<{ snapshots: BridgeGridSnapshot[]; nextAfter: number | null; minPendingId?: number | null }> {
  return call(`/grid/snapshots?after=${after}&limit=${limit}`);
}
