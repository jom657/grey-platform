/**
 * Demo data for the agent action cards (W3 Task 7) and the large-file row (W3 Task 2): one Content
 * agent chat for a client whose reply carries a stored image, two large files, and five actions:
 * a PENDING Business Profile post (with the image and a schedule), a FAILED social post (with a raw
 * detail only the team sees), a DONE Google Doc, a DISMISSED WordPress draft and a PENDING Business
 * Profile update (W3 Task 13: a description change, a removed service, a category change, a manual
 * step and a filled `current`). Nothing runs and nothing is sent: the rows are written directly, no
 * executor is called, and Google is never read (the location and `before` values are made up).
 *
 * Usage:
 *   npx tsx scripts/seed-agent-actions-demo.ts <clientAccountId>
 *
 * - Idempotent: the chat id is fixed per client (`demo-agent-actions-<clientId>`); re-running
 *   deletes that chat (messages and files cascade) and its actions, then writes them again.
 * - Refuses unless DATABASE_URL is platform_dev (checked on the decoded database name).
 * - Doesn't change the agency's features: the cards show only where AI agents are on.
 */
import "dotenv/config";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";

const DAY_MS = 86_400_000;

async function main(): Promise<void> {
  assertPlatformDatabase(process.env.DATABASE_URL);
  const clientId = process.argv[2];
  if (!clientId) {
    console.error("Usage: npx tsx scripts/seed-agent-actions-demo.ts <clientAccountId>");
    process.exit(1);
  }
  // Allowlist on the decoded name (pg decodes it too), so no other platform_* database is touched.
  const dbName = decodeURIComponent(new URL(process.env.DATABASE_URL!).pathname.slice(1));
  if (dbName !== "platform_dev") {
    console.error(`Refusing to seed demo agent actions into ${dbName}: platform_dev only.`);
    process.exit(1);
  }
  const { default: prisma } = await import("../src/lib/prisma");
  const { default: sharp } = await import("sharp");
  try {
    const client = await prisma.clientAccount.findUnique({
      where: { id: clientId },
      select: { id: true, businessName: true, agencyId: true, agency: { select: { name: true, features: true } } },
    });
    if (!client) throw new Error(`No client ${clientId} in ${dbName}`);
    console.log(`Seeding demo agent actions in ${dbName} for ${client.businessName} (${client.agency.name})`);
    for (const key of ["tool:agents", "agent:content"]) {
      if (!client.agency.features.includes(key)) console.warn(`  note: ${key} is off for this agency, so the cards won't show`);
    }

    // A chat is created by someone: one of the agency's users, else a platform admin.
    const author =
      (await prisma.user.findFirst({ where: { agencyId: client.agencyId }, select: { id: true } })) ??
      (await prisma.user.findFirst({ where: { role: "ADMIN" }, select: { id: true } }));
    if (!author) throw new Error(`No user to own the demo chat in ${dbName}`);

    const chatId = `demo-agent-actions-${client.id}`;
    const removed = await prisma.agentProposal.deleteMany({ where: { chatId } });
    await prisma.agentChat.deleteMany({ where: { id: chatId } });
    if (removed.count) console.log(`  removed ${removed.count} earlier demo actions`);

    const now = Date.now();
    const sentAt = new Date(now - 10 * 60_000);
    await prisma.agentChat.create({
      data: { id: chatId, agencyId: client.agencyId, clientAccountId: client.id, agentKey: "content", title: "Demo: winter promotion", createdById: author.id },
    });
    await prisma.agentChatMessage.create({
      data: { chatId, role: "USER", content: "Draft a winter promotion post and a social post, and a Google Doc with the plan.", createdById: author.id, createdAt: sentAt },
    });
    const reply = await prisma.agentChatMessage.create({
      data: {
        chatId,
        role: "ASSISTANT",
        status: "DONE",
        content: "Here are the drafts. Approve each one when it looks right.",
        createdAt: new Date(sentAt.getTime() + 1),
        startedAt: new Date(sentAt.getTime() + 1_000),
        finishedAt: new Date(sentAt.getTime() + 95_000),
        inputTokens: 1200,
        outputTokens: 2400,
        cacheReadTokens: 40_000,
        cacheWriteTokens: 300,
        numTurns: 7,
        largeFiles: [
          { name: "site-audit.zip", size: 48_000_000, sha256: "a".repeat(64) },
          { name: "walkthrough.mp4", size: 120_000_000, sha256: "b".repeat(64) },
        ],
      },
      select: { id: true },
    });

    const png = await sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 47, g: 111, b: 237 } } }).png().toBuffer();
    await prisma.agentFile.create({
      data: { chatId, messageId: reply.id, name: "winter-promo.png", size: png.byteLength, mimeType: "image/png", data: new Uint8Array(png) },
    });

    const base = { clientAccountId: client.id, chatId, messageId: reply.id, agentKey: "content", kind: "ACTION" as const };
    await prisma.agentProposal.create({
      data: {
        ...base,
        actionKind: "gbp_post",
        status: "PENDING",
        payload: {
          body: "Stay warm this winter: book a furnace tune-up this month and get 20% off. Our technicians check every part and leave your home spotless.",
          ctaType: "BOOK",
          ctaUrl: "https://example.com/book",
          imageFile: "winter-promo.png",
          scheduledFor: new Date(now + 2 * DAY_MS).toISOString(),
        },
        createdAt: new Date(sentAt.getTime() + 10_000),
      },
    });
    await prisma.agentProposal.create({
      data: {
        ...base,
        actionKind: "social_post",
        status: "FAILED",
        version: 1,
        attempts: 1,
        payload: { text: "Winter tune-ups are 20% off this month. Book yours today!", channels: ["facebook", "instagram"], imageFile: "winter-promo.png", link: "https://example.com/book" },
        error: "Posting to social channels is off right now.",
        errorDetail: "Demo detail: the raw provider text shows here for the team only.",
        startedAt: new Date(now - 5 * 60_000),
        finishedAt: new Date(now - 5 * 60_000 + 2_000),
        decidedAt: new Date(now - 5 * 60_000),
        createdAt: new Date(sentAt.getTime() + 20_000),
      },
    });
    await prisma.agentProposal.create({
      data: {
        ...base,
        actionKind: "google_doc",
        status: "DONE",
        attempts: 1,
        payload: { title: "Winter promotion plan", markdown: "# Winter promotion plan\n\n" + "- Week 1: Business Profile post and social post.\n".repeat(20), folder: "Plans" },
        resultUrl: "https://docs.google.com/document/d/demo/edit",
        resultNote: "Saved to Plans in the client's Drive.",
        startedAt: new Date(now - 4 * 60_000),
        finishedAt: new Date(now - 4 * 60_000 + 3_000),
        decidedAt: new Date(now - 4 * 60_000),
        createdAt: new Date(sentAt.getTime() + 30_000),
      },
    });
    await prisma.agentProposal.create({
      data: {
        ...base,
        actionKind: "wp_draft",
        status: "DISMISSED",
        payload: { type: "post", title: "Five signs your furnace needs a tune-up", markdown: "Short draft text." },
        decidedAt: new Date(now - 3 * 60_000),
        createdAt: new Date(sentAt.getTime() + 40_000),
      },
    });
    const ROOFING = "categories/gcid:roofing_contractor";
    const GUTTER = "categories/gcid:gutter_cleaning_service";
    const SIDING = "categories/gcid:siding_contractor";
    await prisma.agentProposal.create({
      data: {
        ...base,
        agentKey: "seo",
        actionKind: "gbp_profile_update",
        status: "PENDING",
        payload: {
          reason: "The description is thin and doesn't name the main services; siding is most of the work now, and one listed service isn't offered anymore.",
          description:
            "Family-owned roofing and siding team serving the county since 1998. We repair storm damage, replace worn roofs and install new siding, with free written estimates and a clean site at the end of every job.",
          categories: { primary: SIDING, additional: [ROOFING, GUTTER] },
          services: [
            { kind: "structured", serviceTypeId: "job_type_id:roof_repair", description: "Leaks and storm damage fixed fast." },
            { kind: "freeform", categoryId: SIDING, name: "Vinyl siding installation", price: { currencyCode: "USD", amount: 4500 } },
          ],
          manualSteps: ["Add the three shingle lines as products in Business Profile (Products can't be sent through Google's API)."],
          current: {
            locationName: "accounts/000000000000000000000/locations/0000000000000000000",
            locationTitle: client.businessName ?? "Demo location",
            regionCode: "US",
            languageCode: "en",
            before: {
              description: "Roofing company.",
              categories: { primary: ROOFING, additional: [GUTTER] },
              services: [
                { kind: "structured", serviceTypeId: "job_type_id:roof_repair" },
                { kind: "structured", serviceTypeId: "job_type_id:gutter_cleaning", description: "Seasonal gutter cleaning." },
              ],
            },
            categoryNames: { [ROOFING]: "Roofing contractor", [GUTTER]: "Gutter cleaning service", [SIDING]: "Siding contractor" },
            serviceTypeNames: { "job_type_id:roof_repair": "Roof repair", "job_type_id:gutter_cleaning": "Gutter cleaning" },
          },
        },
        createdAt: new Date(sentAt.getTime() + 50_000),
      },
    });
    console.log(`  chat ${chatId}: 1 reply with an image, 2 large files and 5 actions (2 PENDING, FAILED, DONE, DISMISSED)`);
    console.log(`  open /portal/clients/${client.id}?tab=this-month (Agent actions) or ?agents=1 (Content agent chat)`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
