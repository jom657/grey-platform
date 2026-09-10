import { notifyWhatsappSchema } from "@/lib/lsa/config-schema";

describe("notifyWhatsappSchema", () => {
  it("accepts a full settings object", () => {
    const r = notifyWhatsappSchema.safeParse({
      enabled: true,
      onNewLead: true,
      onConsumerReply: false,
      onAutoReply: false,
      onSequenceComplete: true,
    });
    expect(r.success).toBe(true);
  });
  it("rejects non-boolean fields", () => {
    const r = notifyWhatsappSchema.safeParse({ enabled: "yes" });
    expect(r.success).toBe(false);
  });
});
