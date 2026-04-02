import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { WhatsappSettings } from "@/components/admin/whatsapp-settings";

export default async function AdminWhatsappPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (currentUser?.role !== "ADMIN") redirect("/dashboard");

  const conn = await prisma.whatsappConnection
    .findUnique({ where: { id: "default" } })
    .catch(() => null);

  return (
    <div className="p-6">
      <div className="mx-auto max-w-2xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold">WhatsApp Integration</h1>
          <p className="text-muted-foreground mt-1">
            Connect a WhatsApp account to enable group chat feeds in projects.
          </p>
        </div>
        <WhatsappSettings
          initialStatus={conn?.status ?? "DISCONNECTED"}
          initialPhone={conn?.phoneNumber ?? null}
        />
      </div>
    </div>
  );
}
