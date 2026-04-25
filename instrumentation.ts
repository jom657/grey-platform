export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { autoConnect } = await import("./src/lib/whatsapp/connection");
    await autoConnect().catch((err) =>
      console.error("[WhatsApp] autoConnect failed:", err)
    );

    const { startScheduler } = await import("./src/lib/scheduler");
    startScheduler();

    if (process.env.AGENTS_MODULE_ENABLED === "true") {
      const { startIngestionWorker } = await import(
        "./src/lib/agents/workers/ingestion.worker"
      );
      const { startSkillWorker } = await import(
        "./src/lib/agents/workers/skill.worker"
      );
      const { startMemoryWorker } = await import(
        "./src/lib/agents/workers/memory.worker"
      );
      startIngestionWorker();
      startSkillWorker();
      startMemoryWorker();
      console.log("[agents] BullMQ workers started");
    }
  }
}
