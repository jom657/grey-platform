export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Safe mode: with OUTBOUND_MODE off (the default) nothing in the background
    // starts — no scheduler, no workers, no WhatsApp connection. A copied
    // database must never act on real clients. Sends are also refused at the
    // send layer (src/lib/platform/outbound.ts), for the inline fallbacks.
    const { shouldStartBackgroundJobs, getOutboundMode, analyticsFetchOnly, analyticsBackfillOnly, agentsCarveOut } = await import("@/lib/platform/outbound");

    // Our team's website builds: started where the agent worker is, and only while the module is on.
    const startWebsiteWorker = async () => {
      const { isModuleEnabled } = await import("@/lib/platform/modules");
      if (!isModuleEnabled("websites")) return;
      try {
        const { startWebsiteWorker: start } = await import("@/lib/websites/worker");
        start().on("error", (err: NodeJS.ErrnoException) => {
          if (err.code !== "ECONNREFUSED" && err.code !== "ENOTFOUND") console.error("[website-builder] worker error:", err.message);
        });
        console.log("[website-builder] worker started");
      } catch (err) {
        console.error("[website-builder] worker failed to start:", err);
      }
    };

    // AGENTS=on outside live: only the agent, website and transcribe workers. No scheduler, no sender.
    const startAgentWorkerOnly = async () => {
      if (shouldStartBackgroundJobs() || !agentsCarveOut()) return;
      const { redisMissingInProduction } = await import("@/lib/platform/redis-config");
      if (redisMissingInProduction()) {
        console.error("[instrumentation] AGENTS=on but REDIS_URL is not set in production: agent worker not started");
        return;
      }
      try {
        const { startAgencyAgentWorker } = await import("@/lib/agency-agents/worker");
        const w = startAgencyAgentWorker();
        w.on("error", (err: NodeJS.ErrnoException) => {
          if (err.code !== "ECONNREFUSED" && err.code !== "ENOTFOUND") console.error("[agency-agent] worker error:", err.message);
        });
        console.log(`[instrumentation] OUTBOUND_MODE=${getOutboundMode()} + AGENTS=on: agent worker started`);
      } catch (err) {
        console.error("[instrumentation] agent worker failed to start:", err);
      }
      await startWebsiteWorker();
      // Team MCP transcripts: started exactly where the agent worker is.
      try {
        const { startTranscribeWorker } = await import("@/lib/team-mcp/transcribe-worker");
        await startTranscribeWorker();
        console.log(`[instrumentation] OUTBOUND_MODE=${getOutboundMode()} + AGENTS=on: transcribe worker started`);
      } catch (err) {
        console.error("[instrumentation] transcribe worker failed to start:", err);
      }
    };
    if (!shouldStartBackgroundJobs() && analyticsBackfillOnly()) {
      // ANALYTICS_FETCH=backfill: only the 30-day history of newly linked sources,
      // no nightly fetch. Reads only; nothing else starts.
      try {
        const { startAnalyticsJobs } = await import("@/lib/analytics-store/jobs");
        await startAnalyticsJobs({ mode: "backfill-only" });
      } catch (err) {
        console.error("[instrumentation] analytics backfill mode failed to start:", err);
      }
      console.log(`[instrumentation] OUTBOUND_MODE=${getOutboundMode()} + ANALYTICS_FETCH=backfill: only the analytics backfill started`);
      await startAgentWorkerOnly();
      return;
    }
    if (!shouldStartBackgroundJobs() && analyticsFetchOnly()) {
      // Pre-launch fetch mode (OUTBOUND_MODE=off + ANALYTICS_FETCH=on): only the
      // analytics-fetch worker and its planner (nightly plan + backfill). They
      // only read from Google/Meta/CallRail; no scheduler, no sender, no other worker.
      const { redisMissingInProduction } = await import("@/lib/platform/redis-config");
      if (redisMissingInProduction()) {
        console.error("[instrumentation] ANALYTICS_FETCH=on but REDIS_URL is not set in production: analytics worker not started");
        if (agentsCarveOut()) console.error("[instrumentation] AGENTS=on but REDIS_URL is not set in production: agent worker not started");
        return;
      }
      try {
        const { startAnalyticsJobs } = await import("@/lib/analytics-store/jobs");
        await startAnalyticsJobs({ mode: "fetch-only" });
      } catch (err) {
        console.error("[instrumentation] analytics fetch mode failed to start:", err);
      }
      console.log(`[instrumentation] OUTBOUND_MODE=${getOutboundMode()} + ANALYTICS_FETCH=on: only the analytics fetch worker and planner started`);
      await startAgentWorkerOnly();
      return;
    }
    if (!shouldStartBackgroundJobs()) {
      console.log(
        `[instrumentation] OUTBOUND_MODE=${getOutboundMode()}: scheduler, workers and WhatsApp connection not started`
      );
      await startAgentWorkerOnly();
      return;
    }

    // Redis is required in production: without it health reports 503 and the
    // BullMQ workers (which would dial localhost) are not started, so the inline
    // fallbacks can't quietly take over. Local dev keeps the fallbacks.
    const { redisMissingInProduction } = await import("@/lib/platform/redis-config");
    const skipWorkers = redisMissingInProduction();
    if (skipWorkers) {
      console.error(
        "[instrumentation] REDIS_URL is not set in production: BullMQ workers not started, /api/health reports 503"
      );
    }

    // Boot the cron scheduler FIRST, in its own try/catch. It's synchronous and
    // must never be blocked by a slow/hanging startup step — previously it ran
    // AFTER an awaited WhatsApp auto-connect, so a pending baileys connection
    // starved every automation (LSA, GBP, digests, GHL reconcile) of its timer.
    //
    // Not in local dev unless ENABLE_SCHEDULER_IN_DEV=true: dev shares the prod
    // database and API credentials, so a second scheduler double-sends and burns
    // shared quotas (the Google Ads developer token's daily operations cap).
    const runScheduler =
      process.env.NODE_ENV === "production" || process.env.ENABLE_SCHEDULER_IN_DEV === "true";
    if (!runScheduler) {
      console.log("[instrumentation] dev: scheduler off (set ENABLE_SCHEDULER_IN_DEV=true to run it)");
    } else {
      try {
        const { startScheduler } = await import("@/lib/scheduler");
        startScheduler();
      } catch (err) {
        console.error("[instrumentation] startScheduler failed:", err);
      }
    }

    // Analytics store: the analytics-fetch worker plus its schedule (nightly plan,
    // backfill, partition monitor, retention, month-close VACUUM, weekly ANALYZE).
    if (runScheduler && !skipWorkers) {
      try {
        const { startAnalyticsJobs } = await import("@/lib/analytics-store/jobs");
        await startAnalyticsJobs({ mode: "full" });
      } catch (err) {
        console.error("[instrumentation] analytics jobs failed to start:", err);
      }
    }

    // No WhatsApp auto-connect: there is no house number in server settings
    // (Task B0). Every number is an agency's Whapi connection, reached by webhook.

    // CRM webhook worker — always on (independent of AGENTS_MODULE_ENABLED
    // because the integration is admin-facing, not agent-facing).
    // Redis is optional: when unavailable, the receiver route falls
    // back to inline processing so events don't drop on the floor.
    if (!skipWorkers) {
      try {
        const { startCrmWebhookWorker } = await import("@/lib/crm/webhooks/worker");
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
    }

    // Provisioning worker — always on (independent of AGENTS_MODULE_ENABLED).
    // Redis optional: completeOnboarding falls back to inline provisioning when
    // the queue can't be reached.
    if (!skipWorkers) {
      try {
        const { startProvisioningWorker } = await import("@/lib/provisioning/worker");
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
    }

    // Email reply drafts — one sidecar draft at a time. Redis optional
    // (enqueueDraft falls back to an in-process one-at-a-time chain).
    if (!skipWorkers) {
      try {
        const { startEmailReplyWorker } = await import("@/lib/email-replies/worker");
        const replyWorker = startEmailReplyWorker();
        replyWorker.on("error", (err: NodeJS.ErrnoException) => {
          if (err.code !== "ECONNREFUSED" && err.code !== "ENOTFOUND") {
            console.error("[email-reply] worker error:", err.message);
          }
        });
        console.log("[email-reply] BullMQ worker started (Redis optional)");
      } catch (err) {
        console.warn("[email-reply] worker could not start — inline fallback active:", (err as Error).message);
      }
    }

    // Vault worker — creates new clients' Vaultwarden collections. Redis optional
    // (enqueueVaultCollection falls back inline); no-op when the vault isn't configured.
    if (!skipWorkers) {
      try {
        const { startVaultWorker } = await import("@/lib/vault/worker");
        const vaultWorker = startVaultWorker();
        vaultWorker.on("error", (err: NodeJS.ErrnoException) => {
          if (err.code !== "ECONNREFUSED" && err.code !== "ENOTFOUND") {
            console.error("[vault] worker error:", err.message);
          }
        });
        console.log("[vault] BullMQ worker started (Redis optional)");
      } catch (err) {
        console.warn("[vault] worker could not start — inline fallback active:", (err as Error).message);
      }
    }

    // Agency agents (portal chat): the same worker the AGENTS=on carve-out starts.
    if (!skipWorkers) {
      try {
        const { startAgencyAgentWorker } = await import("@/lib/agency-agents/worker");
        const agentWorker = startAgencyAgentWorker();
        agentWorker.on("error", (err: NodeJS.ErrnoException) => {
          if (err.code !== "ECONNREFUSED" && err.code !== "ENOTFOUND") {
            console.error("[agency-agent] worker error:", err.message);
          }
        });
        console.log("[agency-agent] agent worker started");
      } catch (err) {
        console.warn("[agency-agent] worker could not start — inline fallback active:", (err as Error).message);
      }
      await startWebsiteWorker();
    }

    // Team MCP transcripts: started under the same rule as the agent worker above.
    if (!skipWorkers) {
      try {
        const { startTranscribeWorker } = await import("@/lib/team-mcp/transcribe-worker");
        await startTranscribeWorker();
        console.log("[transcribe] worker started");
      } catch (err) {
        console.warn("[transcribe] worker could not start:", (err as Error).message);
      }
    }

    if (process.env.AGENTS_MODULE_ENABLED === "true" && !skipWorkers) {
      try {
        const { startIngestionWorker } = await import(
          "@/lib/agents/workers/ingestion.worker"
        );
        const { startSkillWorker } = await import("@/lib/agents/workers/skill.worker");
        const { startMemoryWorker } = await import("@/lib/agents/workers/memory.worker");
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
        console.warn(
          "[agents] BullMQ workers could not start — sync fallback active:",
          (err as Error).message
        );
      }
    }
  }
}
