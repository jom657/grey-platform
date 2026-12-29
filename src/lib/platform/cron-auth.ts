import { createHash, timingSafeEqual } from "node:crypto";

const digest = (s: string) => createHash("sha256").update(s).digest();

/**
 * May this caller run a job an outside timer triggers? In production only with
 * `Authorization: Bearer <CRON_SECRET>`, and nobody while the secret isn't set. A header like
 * `x-vercel-cron` proves nothing: anyone can send it.
 */
export function cronAllowed(request: Request): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  const secret = process.env.CRON_SECRET;
  return !!secret && timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));
}
