import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { listWhatsappNumbers } from "@/actions/whatsapp";
import { WhatsappSettings } from "@/components/admin/whatsapp-settings";

export default async function AdminWhatsappPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (currentUser?.role !== "ADMIN") redirect("/dashboard");

  const overview = (await listWhatsappNumbers()) ?? { numbers: [], linkedGroupCount: 0 };

  return (
    <div className="p-6">
      <div className="mx-auto max-w-2xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold">WhatsApp Integration</h1>
          <p className="text-muted-foreground mt-1">
            Group chat feeds in projects come from each agency&apos;s own WhatsApp number.
          </p>
        </div>
        <WhatsappSettings numbers={overview.numbers} linkedGroupCount={overview.linkedGroupCount} />
      </div>
    </div>
  );
}
