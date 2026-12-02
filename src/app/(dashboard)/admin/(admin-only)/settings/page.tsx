import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { isDriveConfigured } from "@/lib/google-drive";
import { GoogleDriveSettings } from "@/components/admin/google-drive-settings";
import { getGeneralDriveFolderId } from "@/actions/google-drive";

export default async function AdminSettingsPage() {
  const session = await auth();

  if (!session?.user) {
    redirect("/login");
  }

  // Check if user is admin
  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "ADMIN") {
    redirect("/dashboard");
  }

  // Fetch all projects with their Drive folder settings
  const projects = await prisma.project.findMany({
    select: {
      id: true,
      name: true,
      googleDriveFolderId: true,
    },
    orderBy: { name: "asc" },
  });

  const driveConfigured = await isDriveConfigured();
  const generalDriveFolderId = await getGeneralDriveFolderId();

  return (
    <div className="flex-1 p-4 md:p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="text-muted-foreground">
          Configure system settings and integrations
        </p>
      </div>

      <div className="space-y-6">
        <GoogleDriveSettings
          projects={projects}
          isDriveConfigured={driveConfigured}
          generalDriveFolderId={generalDriveFolderId}
        />
      </div>
    </div>
  );
}
