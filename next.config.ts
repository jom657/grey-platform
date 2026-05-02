import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@whiskeysockets/baileys", "pino", "pino-pretty", "ioredis", "bullmq", "pdf-parse", "mammoth", "xlsx", "tiktoken", "ffmpeg-static"],
};

export default nextConfig;
