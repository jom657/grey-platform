export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { autoConnect } = await import("./src/lib/whatsapp/connection");
    await autoConnect().catch((err) =>
      console.error("[WhatsApp] autoConnect failed:", err)
    );

    const { startScheduler } = await import("./src/lib/scheduler");
    startScheduler();
  }
}
