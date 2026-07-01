export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const waProvider = (process.env.WHATSAPP_PROVIDER ?? "baileys").toLowerCase();
    if (waProvider === "baileys") {
      const { autoConnect } = await import("./src/lib/whatsapp/connection");
      await autoConnect().catch((err) =>
        console.error("[WhatsApp] autoConnect failed:", err)
      );
    } else {
      console.log(
        `[instrumentation] WHATSAPP_PROVIDER=${waProvider} — skipping Baileys auto-connect`
      );
    }

    const { startScheduler } = await import("./src/lib/scheduler");
    startScheduler();

    // CRM webhook worker — always on (independent of AGENTS_MODULE_ENABLED
    // because the integration is admin-facing, not agent-facing).
    // Redis is optional: when unavailable, the receiver route falls
    // back to inline processing so events don't drop on the floor.
    try {
      const { startCrmWebhookWorker } = await import(
        "./src/lib/crm/webhooks/worker"
      );
      const crmWorker = startCrmWebhookWorker();
      crmWorker.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code !== "ECONNREFUSED" && err.code !== "ENOTFOUND") {
          console.error("[crm-webhook] worker error:", err.message);
        }
      });
      console.log("[crm-webhook] BullMQ worker started (Redis optional)");
    } catch (err) {
      console.warn(
        "[crm-webhook] worker could not start — inline fallback active:",
        (err as Error).message
      );
    }

    // Provisioning worker — always on (independent of AGENTS_MODULE_ENABLED).
    // Redis optional: completeOnboarding falls back to inline provisioning when
    // the queue can't be reached.
    try {
      const { startProvisioningWorker } = await import(
        "./src/lib/provisioning/worker"
      );
      const provWorker = startProvisioningWorker();
      provWorker.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code !== "ECONNREFUSED" && err.code !== "ENOTFOUND") {
          console.error("[provisioning] worker error:", err.message);
        }
      });
      console.log("[provisioning] BullMQ worker started (Redis optional)");
    } catch (err) {
      console.warn(
        "[provisioning] worker could not start — inline fallback active:",
        (err as Error).message
      );
    }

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
