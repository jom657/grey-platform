import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@whiskeysockets/baileys", "pino", "pino-pretty", "ioredis", "bullmq", "pdf-parse", "mammoth", "xlsx", "tiktoken", "ffmpeg-static"],
  // The type check inside `next build` ran the Railway build out of memory (JS heap at
  // 4 GB, 2026-12-07). CI already runs `npx tsc --noEmit` on staging and main and blocks
  // the merge on a type error, so the build skips its own copy of that check.
  typescript: { ignoreBuildErrors: true },
  // The user guide is a static page in public/guide (no login; only the team sidebar links it).
  // Relative image paths need the file URL, so /guide redirects to it; never indexed.
  async redirects() {
    return [{ source: "/guide", destination: "/guide/index.html", permanent: false }];
  },
  async headers() {
    return [{ source: "/guide/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }];
  },
};

// Stable encryption key for server actions. Without this, Next.js
// generates a fresh key per build → action IDs change on every deploy
// → users with open tabs from before the deploy hit "Failed to find
// Server Action <hash>" errors. This Next.js version reads the key
// from process.env at boot time, NOT from next.config.ts. So we set
// the well-known NEXT_SERVER_ACTIONS_ENCRYPTION_KEY here if it isn't
// already set — falling back to AUTH_SECRET (long-lived + high-entropy
// + already required for the app to boot). Admins can override by
// setting NEXT_SERVER_ACTIONS_ENCRYPTION_KEY explicitly in Railway env.
if (!process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY && process.env.AUTH_SECRET) {
  process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY = process.env.AUTH_SECRET;
}

export default nextConfig;
