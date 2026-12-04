import { listAgencies } from "@/actions/agencies";
import { getPlatformAccount } from "@/actions/platform-connections";
import { AgenciesList } from "@/components/admin/agencies/AgenciesList";
import { PlatformAccountCard } from "@/components/admin/agencies/PlatformAccountCard";
import { PlatformGbpAccountCard } from "@/components/admin/agencies/PlatformGbpAccountCard";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

export default async function AgenciesPage({ searchParams }: { searchParams: Promise<{ platform?: string }> }) {
  const [agencies, session, { platform }] = await Promise.all([listAgencies(), auth(), searchParams]);
  const user = session?.user?.id
    ? await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } })
    : null;
  // The platform account is ADMIN only; the rest of the agency page is for the whole team.
  const account = user?.role === "ADMIN" ? await getPlatformAccount() : null;
  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-6 lg:p-8">
      <AgenciesList agencies={agencies} />
      {account && <PlatformAccountCard account={account} result={platform?.startsWith("gbp_") ? null : (platform ?? null)} />}
      {account && <PlatformGbpAccountCard gbp={account.gbp} result={platform?.startsWith("gbp_") ? platform : null} />}
    </div>
  );
}
