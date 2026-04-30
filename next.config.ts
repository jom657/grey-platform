import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@whiskeysockets/baileys", "pino", "pino-pretty", "ioredis", "bullmq", "voyageai", "pdf-parse", "mammoth", "xlsx", "tiktoken", "ffmpeg-static"],
};

export default nextConfig;
