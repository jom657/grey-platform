import prisma from "@/lib/prisma";

// The author of everything Muse writes (comments, activity). Inactive with no
// password, so no login path accepts it.

export const MUSE_BOT_EMAIL = "muse-bot@system.magnetos";
export const MUSE_BOT_NAME = "MagBot (Muse)";

let cachedId: string | null = null;

export async function getMuseBotUserId(): Promise<string> {
  if (cachedId) return cachedId;
  const user = await prisma.user.upsert({
    where: { email: MUSE_BOT_EMAIL },
    update: {},
    create: { email: MUSE_BOT_EMAIL, name: MUSE_BOT_NAME, role: "MEMBER", isActive: false, password: null },
    select: { id: true },
  });
  cachedId = user.id;
  return user.id;
}
