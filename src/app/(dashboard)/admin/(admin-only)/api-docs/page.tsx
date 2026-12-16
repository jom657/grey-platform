import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { ApiDocsContent } from "@/components/admin/api-docs-content";
import { TeamApiDocs } from "@/components/admin/team-api-docs";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { appUrl } from "@/lib/app-url";
import { isModuleEnabled } from "@/lib/platform/modules";
import { describeTeamTools } from "@/lib/team-mcp/describe";
import { TEAM_AGENCY_LIMIT, TEAM_KEY_LIMIT } from "@/lib/team-mcp/limits";

export default async function AdminApiDocsPage() {
  const session = await auth();

  if (!session?.user) {
    redirect("/login");
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "ADMIN") {
    redirect("/dashboard");
  }

  const teamDocs = (
    <TeamApiDocs
      groups={describeTeamTools()}
      endpoint={appUrl("/api/team-mcp").href}
      keyPerMinute={TEAM_KEY_LIMIT.cap}
      agencyPerMinute={TEAM_AGENCY_LIMIT.cap}
    />
  );
  // The older REST API and MCP server need a key from the API Keys page, so their docs show only with it.
  const showOlder = isModuleEnabled("api-keys");

  return (
    <div className="flex-1 p-4 md:p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold">API Docs</h1>
        <p className="text-muted-foreground">How to connect Claude and our agents to the platform, and every tool they can use.</p>
      </div>

      {showOlder ? (
        <Tabs defaultValue="team" className="gap-6">
          <TabsList>
            <TabsTrigger value="team">Team agents</TabsTrigger>
            <TabsTrigger value="older">REST API and older tools</TabsTrigger>
          </TabsList>
          <TabsContent value="team">{teamDocs}</TabsContent>
          <TabsContent value="older">
            <ApiDocsContent />
          </TabsContent>
        </Tabs>
      ) : (
        teamDocs
      )}
    </div>
  );
}
