export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { autoConnect } = await import("./src/lib/whatsapp/connection");
    await autoConnect().catch((err) =>
      console.error("[WhatsApp] autoConnect failed:", err)
    );

    const { startScheduler } = await import("./src/lib/scheduler");
    startScheduler();

    if (process.env.AGENTS_MODULE_ENABLED === "true") {
      try {
        const { startIngestionWorker } = await import(
          "./src/lib/agents/workers/ingestion.worker"
        );
        const { startSkillWorker } = await import(
          "./src/lib/agents/workers/skill.worker"
        );
        const { startMemoryWorker } = await import(
          "./src/lib/agents/workers/memory.worker"
        );
        const ingestionWorker = startIngestionWorker();
        const skillWorker = startSkillWorker();
        const memoryWorker = startMemoryWorker();

        // Suppress ECONNREFUSED on each worker — sync fallback handles it
        for (const w of [ingestionWorker, skillWorker, memoryWorker]) {
          w.on("error", (err: NodeJS.ErrnoException) => {
            if (err.code !== "ECONNREFUSED" && err.code !== "ENOTFOUND") {
              console.error("[agents] worker error:", err.message);
            }
          });
        }

        console.log("[agents] BullMQ workers started (Redis optional)");
      } catch (err) {
        console.warn("[agents] BullMQ workers could not start — sync fallback active:", (err as Error).message);
      }
    }
  }
}
