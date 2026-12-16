"use client";

import { useState } from "react";
import { Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/button";

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Button
      variant="ghost"
      size="icon"
      className="absolute top-2 right-2 h-7 w-7 text-muted-foreground hover:text-foreground"
      onClick={handleCopy}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-green-500" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
    </Button>
  );
}

export function CodeBlock({ children }: { children: string }) {
  return (
    <div className="relative rounded-lg bg-zinc-950 text-zinc-100 p-4 text-sm overflow-x-auto">
      <CopyButton text={children.trim()} />
      <pre className="pr-8">
        <code>{children.trim()}</code>
      </pre>
    </div>
  );
}

function Endpoint({
  method,
  path,
  description,
  children,
}: {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  description: string;
  children: React.ReactNode;
}) {
  const methodColors: Record<string, string> = {
    GET: "bg-emerald-500/10 text-emerald-600 border-emerald-500/20",
    POST: "bg-blue-500/10 text-blue-600 border-blue-500/20",
    PUT: "bg-amber-500/10 text-amber-600 border-amber-500/20",
    PATCH: "bg-violet-500/10 text-violet-600 border-violet-500/20",
    DELETE: "bg-red-500/10 text-red-600 border-red-500/20",
  };
  const methodColor = methodColors[method] || methodColors.GET;

  return (
    <div className="rounded-lg border overflow-hidden">
      <div className="border-b bg-muted/30 px-5 py-4">
        <div className="flex items-center gap-3">
          <span
            className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-bold ${methodColor}`}
          >
            {method}
          </span>
          <code className="text-sm font-semibold">{path}</code>
        </div>
        <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="p-5 space-y-4">{children}</div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h4 className="text-sm font-semibold mb-2">{title}</h4>
      {children}
    </div>
  );
}

export function ParamTable({
  params,
}: {
  params: { name: string; type: string; required: boolean; description: string }[];
}) {
  return (
    <div className="rounded-md border overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-muted/40 border-b">
            <th className="px-3 py-2 text-left font-medium text-muted-foreground">
              Parameter
            </th>
            <th className="px-3 py-2 text-left font-medium text-muted-foreground">
              Type
            </th>
            <th className="px-3 py-2 text-left font-medium text-muted-foreground">
              Required
            </th>
            <th className="px-3 py-2 text-left font-medium text-muted-foreground">
              Description
            </th>
          </tr>
        </thead>
        <tbody>
          {params.map((p) => (
            <tr key={p.name} className="border-b last:border-0">
              <td className="px-3 py-2">
                <code className="text-xs bg-muted rounded px-1.5 py-0.5">
                  {p.name}
                </code>
              </td>
              <td className="px-3 py-2 text-muted-foreground">{p.type}</td>
              <td className="px-3 py-2">
                {p.required ? (
                  <span className="text-xs font-medium text-amber-600">
                    Required
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    Optional
                  </span>
                )}
              </td>
              <td className="px-3 py-2 text-muted-foreground">
                {p.description}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function GroupHeader({ step, title, description }: { step: number; title: string; description: string }) {
  return (
    <div className="flex items-start gap-4 pt-2">
      <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-sm font-bold">
        {step}
      </div>
      <div>
        <h3 className="text-base font-semibold">{title}</h3>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}

export function ApiDocsContent() {
  const [tab, setTab] = useState<"api" | "mcp">("api");
  return (
    <div className="max-w-4xl space-y-8">
      {/* Doc section tabs */}
      <div className="flex items-center gap-1 border-b border-border/60">
        {([["api", "REST API"], ["mcp", "MCP Tools"]] as const).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={
              "relative -mb-px border-b-2 px-4 py-2 text-sm font-medium transition " +
              (tab === key
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground")
            }
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "api" && (
      <div className="space-y-8">
      {/* Authentication */}
      <div className="rounded-lg border p-5 space-y-3">
        <h3 className="text-lg font-semibold">Authentication</h3>
        <p className="text-sm text-muted-foreground">
          All API requests must include an API key in the{" "}
          <code className="bg-muted rounded px-1.5 py-0.5 text-xs">
            Authorization
          </code>{" "}
          header. You can generate API keys from the{" "}
          <a href="/admin/api-keys" className="text-primary underline underline-offset-2">
            API Keys
          </a>{" "}
          page.
        </p>
        <CodeBlock>{`Authorization: Bearer mm_your_api_key_here`}</CodeBlock>
        <p className="text-sm text-muted-foreground">
          All responses use a consistent JSON format:
        </p>
        <CodeBlock>{`// Success
{ "success": true, "data": { ... } }

// Error
{ "success": false, "error": "Error message" }`}</CodeBlock>
      </div>

      {/* Workflow Overview */}
      <div className="rounded-lg border p-5 space-y-4">
        <h3 className="text-lg font-semibold">Project Setup Workflow</h3>
        <p className="text-sm text-muted-foreground">
          Follow these steps in order when setting up a new project programmatically:
        </p>
        <div className="rounded-md border overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted/40 border-b">
                <th className="px-3 py-2 text-left font-medium text-muted-foreground">Step</th>
                <th className="px-3 py-2 text-left font-medium text-muted-foreground">Action</th>
                <th className="px-3 py-2 text-left font-medium text-muted-foreground">Endpoint</th>
              </tr>
            </thead>
            <tbody>
              {[
                { step: "1", action: "Create project (clientEmail dedups returning clients; services[] drives onboarding)", endpoint: "POST /api/ext/projects" },
                { step: "1a", action: "Assign client to project by email (find-or-create CLIENT account + link)", endpoint: "PUT /api/ext/projects/{projectId}/client" },
                { step: "1b (optional)", action: "Set purchased services", endpoint: "PUT /api/ext/projects/{projectId}/services" },
                { step: "2", action: "Create subproject(s) / board(s)", endpoint: "POST /api/ext/projects/{projectId}/subprojects" },
                { step: "3 (optional)", action: "Apply template to a subproject", endpoint: "POST /api/ext/projects/{projectId}/apply-template" },
                { step: "4", action: "Update client details tab", endpoint: "PATCH /api/ext/projects/{projectId}/overview" },
                { step: "5", action: "Link Google Drive folder", endpoint: "PUT /api/ext/projects/{projectId}/drive-folder" },
                { step: "6", action: "Create / manage tasks", endpoint: "POST /api/ext/projects/{projectId}/subprojects/{subprojectId}/tasks" },
                { step: "7", action: "Create / manage subtasks", endpoint: "POST /api/ext/projects/{projectId}/subprojects/{subprojectId}/tasks/{taskId}/subtasks" },
                { step: "8", action: "Project & board progress", endpoint: "GET /api/ext/projects/{projectId}/progress" },
                { step: "9", action: "Task attachments", endpoint: "GET /api/ext/projects/{projectId}/subprojects/{subprojectId}/tasks/{taskId}/attachments" },
                { step: "10", action: "Chat files", endpoint: "GET /api/ext/projects/{projectId}/chat-files" },
                { step: "11", action: "Drive folder files & search", endpoint: "GET /api/ext/projects/{projectId}/drive-files" },
                { step: "12", action: "Read onboarding form answers (General + all services)", endpoint: "GET /api/ext/projects/{projectId}/forms" },
                { step: "Library", action: "Manage project templates", endpoint: "POST /api/ext/templates" },
                { step: "Library", action: "Manage email templates", endpoint: "POST /api/ext/email-templates" },
                { step: "WhatsApp", action: "List clients with a linked WA group (discovery)", endpoint: "GET /api/ext/whatsapp/clients" },
                { step: "WhatsApp", action: "Send a text message to a client's WA group", endpoint: "POST /api/ext/whatsapp/send-message" },
              ].map((row) => (
                <tr key={row.step} className="border-b last:border-0">
                  <td className="px-3 py-2 font-medium">{row.step}</td>
                  <td className="px-3 py-2 text-muted-foreground">{row.action}</td>
                  <td className="px-3 py-2">
                    <code className="text-xs bg-muted rounded px-1.5 py-0.5">{row.endpoint}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Step 1: Create Project ── */}
      <GroupHeader
        step={1}
        title="Create Project & Assign Client"
        description="Create the project (deduped by clientEmail so a returning client never spawns a duplicate), assign the paying client by email, and set purchased services. Subprojects and templates follow."
      />

      <Endpoint
        method="POST"
        path="/api/ext/projects"
        description="Create a project, or — when the same (clientEmail, name) already has a project — merge the new services onto it instead of creating a duplicate. One client can own many projects (one per distinct business name). Returns the projectId needed for all subsequent steps."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              { name: "name", type: "string", required: true, description: "Project name" },
              { name: "ownerId", type: "string", required: true, description: "User ID of the project owner (your internal PM)" },
              {
                name: "agencyId",
                type: "string",
                required: true,
                description: "The agency the client belongs to. Required for every client project; Magnet's own clients use \"agency_magnet\". Missing → 400 (nothing defaults to Magnet). Unknown → 400. A repeat purchase whose client is under another agency → 409. Not needed for kind INTERNAL.",
              },
              {
                name: "clientEmail",
                type: "string",
                required: false,
                description: "Paying client's email. Combined with name into the dedup key <email>::<business name>. Same client + same business name → services merge onto the existing project (same projectId, created:false). Same client + a different business name → a separate project (one client may own many). Omit for legacy create-always.",
              },
              {
                name: "services",
                type: "(string | { code, package })[]",
                required: false,
                description: "Purchased services — drives the onboarding wizard. Each entry is a bare code (\"SEO\") or { code, package }. Codes: SEO, WEB, ADS. Packages — SEO: foundation | maps-domination | omni-presence; WEB: web-design | brand-story | brand-foundation; ADS: local-service-ads | pay-per-click. Unknown code/package → 400.",
              },
              {
                name: "kind",
                type: '"CLIENT" | "INTERNAL"',
                required: false,
                description: "Project type. CLIENT (default when clientEmail or agencyId is present) links a ClientAccount under the agency and owns services/billing on the client; INTERNAL is a team/personal project with no client, agency or services. Defaults to INTERNAL when neither is given.",
              },
              { name: "description", type: "string", required: false, description: "Project description" },
              { name: "memberIds", type: "string[]", required: false, description: "Array of user IDs to add as members" },
              {
                name: "departmentIds",
                type: "string[]",
                required: false,
                description: "Department IDs — all active users in those departments are auto-added as members",
              },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X POST https://your-domain.com/api/ext/projects \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "agencyId": "agency_magnet",
    "name": "Acme Corp Website",
    "ownerId": "cm4x7abc123",
    "clientEmail": "owner@acmecorp.com",
    "services": [{ "code": "SEO", "package": "omni-presence" }, { "code": "WEB", "package": "web-design" }],
    "description": "Full website redesign"
  }'`}</CodeBlock>
        </Section>

        <Section title="Success Response — new client (201)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "projectId": "cm5abc123xyz",
    "created": true,
    "servicesAdded": 2,
    "services": ["SEO", "WEB"]
  }
}`}</CodeBlock>
        </Section>

        <Section title="Success Response — returning client, services merged (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "projectId": "cm5abc123xyz",
    "created": false,
    "servicesAdded": 1,
    "services": ["SEO", "WEB", "ADS"]
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Step 1a: Assign client ── */}
      <Endpoint
        method="PUT"
        path="/api/ext/projects/{projectId}/client"
        description="Assign a client to the project by email. Stamps the clientEmail tag + compound dedup key AND finds-or-creates the CLIENT account for that email, linking it so the client sees the project in their portal. One client can be on many projects (distinct business names). Idempotent. The client signs in via magic link (no password); pass notify:true to also send the branded welcome email."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              { name: "clientEmail", type: "string", required: true, description: "Client's email. Normalized (lowercase + trimmed). Becomes the dedup key + the linked CLIENT account's login." },
              { name: "name", type: "string", required: false, description: "Display name — used only when a brand-new CLIENT account is created for this email." },
              { name: "notify", type: "boolean", required: false, description: "When true, send the branded magic-link welcome email (portal link prefilled with the client's email). Non-fatal; silent no-op if Gmail OAuth is unset. Default false." },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X PUT https://your-domain.com/api/ext/projects/cm5abc123xyz/client \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "clientEmail": "owner@acmecorp.com",
    "name": "Acme Corp",
    "notify": true
  }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "projectId": "cm5abc123xyz",
    "clientEmail": "owner@acmecorp.com",
    "clientUserId": "clu_abc",
    "accountCreated": true,
    "clientUsers": [
      { "id": "clu_abc", "email": "owner@acmecorp.com", "name": "Acme Corp", "isActive": true }
    ]
  }
}`}</CodeBlock>
        </Section>

        <Section title="Conflicts (409)">
          <CodeBlock>{`// This client already has a DIFFERENT project with the same business
// name — reuse that one (assigning to a project with a different name
// is fine; one client can own many projects):
{ "success": false, "error": "This client already has a project with this business name",
  "data": { "projectId": "cm5other999" } }

// Email belongs to a team (non-CLIENT) account:
{ "success": false, "error": "A non-client account already uses this email" }`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/client"
        description="Read the project's assigned client email and linked CLIENT account(s)."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/projects/cm5abc123xyz/client" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "clientEmail": "owner@acmecorp.com",
    "clientUsers": [
      { "id": "clu_abc", "email": "owner@acmecorp.com", "name": "Acme Corp", "isActive": true }
    ]
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="DELETE"
        path="/api/ext/projects/{projectId}/client?email={email}"
        description="Unassign a client: disconnects the CLIENT user from the project and clears clientEmail if that client owned it. The user account itself is never deleted."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl -X DELETE "https://your-domain.com/api/ext/projects/cm5abc123xyz/client?email=owner@acmecorp.com" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": { "clientEmail": null, "clientUsers": [] }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Step 1b: Set services ── */}
      <Endpoint
        method="PUT"
        path="/api/ext/projects/{projectId}/services"
        description="Set/add a project's purchased services after creation. Idempotent — adds any missing codes, never removes or duplicates. Drives which steps the onboarding wizard shows."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              { name: "services", type: "(string | { code, package })[]", required: true, description: "Services to add — bare code or { code, package }. Codes: SEO, WEB, ADS. See POST /projects for package keys. Unknown code/package → 400." },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X PUT https://your-domain.com/api/ext/projects/cm5abc123xyz/services \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{ "services": ["SEO", "GBP"] }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": { "services": ["GBP", "SEO"], "added": 2 }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/services"
        description="List a project's purchased service codes."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/projects/cm5abc123xyz/services" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": { "services": ["GBP", "SEO"] }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/api/ext/projects?q={query}&limit={limit}"
        description="Search projects by exact name (case-insensitive)."
      >
        <Section title="Query Parameters">
          <ParamTable
            params={[
              { name: "q", type: "string", required: true, description: "Exact project name to search" },
              { name: "limit", type: "number", required: false, description: "Max results to return (1–100, default 20)" },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/projects?q=Acme+Corp+Website" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": [
    {
      "id": "cm5abc123xyz",
      "name": "Acme Corp Website",
      "description": "Full website redesign",
      "status": "ACTIVE",
      "ownerId": "cm4x7abc123",
      "ownerName": "Jane Smith",
      "createdAt": "2026-02-28T00:00:00.000Z"
    }
  ]
}`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Step 2: Subprojects ── */}
      <GroupHeader
        step={2}
        title="Create Subproject(s) / Boards"
        description="Each subproject is a Kanban board inside the project. Create one or more boards before applying templates."
      />

      <Endpoint
        method="POST"
        path="/api/ext/projects/{projectId}/subprojects"
        description="Create a board (subproject). Default columns (To Do, In Progress, Done) are created automatically. Optionally apply a template at creation time."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              { name: "name", type: "string", required: true, description: "Board name (e.g. 'Design Phase')" },
              { name: "description", type: "string", required: false, description: "Optional description" },
              { name: "departmentIds", type: "string[]", required: false, description: "One or more department IDs to assign to this board" },
              { name: "memberIds", type: "string[]", required: false, description: "Board-specific member user IDs" },
              {
                name: "templateId",
                type: "string",
                required: false,
                description: "Apply a template to this board immediately on creation (creates columns + tasks from template). An unresolvable templateId returns 404 rather than silently seeding default columns.",
              },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X POST https://your-domain.com/api/ext/projects/cm5abc123xyz/subprojects \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "Design Phase",
    "description": "UI/UX work",
    "departmentIds": ["dept-design-id", "dept-dev-id"]
  }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (201)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "subprojectId": "cm5sub456abc",
    "name": "Design Phase"
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/subprojects"
        description="List all boards (subprojects) for the project."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/projects/cm5abc123xyz/subprojects" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": [
    {
      "id": "cm5sub456abc",
      "name": "Design Phase",
      "description": null,
      "position": 0,
      "department": { "id": "dept-design-id", "name": "Design" },
      "members": [{ "id": "cm4x7def456", "name": "John Doe", "email": "john@example.com" }],
      "_count": { "tasks": 0, "columns": 3 }
    }
  ]
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/subprojects/{subprojectId}"
        description="Get a single subproject with its columns and task counts."
      >
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "id": "cm5sub456abc",
    "name": "Design Phase",
    "columns": [
      { "id": "col1", "name": "To Do", "position": 0, "color": "#6366f1", "_count": { "tasks": 0 } },
      { "id": "col2", "name": "In Progress", "position": 1, "color": "#f59e0b", "_count": { "tasks": 0 } },
      { "id": "col3", "name": "Done", "position": 2, "color": "#22c55e", "_count": { "tasks": 0 } }
    ],
    "_count": { "tasks": 0 }
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="PATCH"
        path="/api/ext/projects/{projectId}/subprojects/{subprojectId}"
        description="Update a subproject's name, description, departments, or members."
      >
        <Section title="Request Body (JSON — all fields optional)">
          <ParamTable
            params={[
              { name: "name", type: "string", required: false, description: "New board name" },
              { name: "description", type: "string", required: false, description: "New description (pass null to clear)" },
              { name: "departmentIds", type: "string[]", required: false, description: "Replace the board's department list with these IDs (pass [] to clear all)" },
              { name: "memberIds", type: "string[]", required: false, description: "Replace the board member list with these user IDs" },
            ]}
          />
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "subprojectId": "cm5sub456abc",
    "name": "Design & Prototyping"
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="DELETE"
        path="/api/ext/projects/{projectId}/subprojects/{subprojectId}"
        description="Delete a subproject and all its columns and tasks (cascade)."
      >
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": { "deleted": "cm5sub456abc" }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Step 3: Apply Template ── */}
      <GroupHeader
        step={3}
        title="Apply Template (Optional)"
        description="Apply a project template to a specific subproject. Clones columns, tasks, subtasks, and assignments."
      />

      <Endpoint
        method="POST"
        path="/api/ext/projects/{projectId}/apply-template"
        description="Apply a template to a specific subproject. Columns are matched by name or created if missing. Tasks are cloned with due dates calculated from dueDays."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              { name: "templateId", type: "string", required: true, description: "ID of the template to apply" },
              { name: "subprojectId", type: "string", required: true, description: "ID of the target subproject/board to apply the template into" },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X POST https://your-domain.com/api/ext/projects/cm5abc123xyz/apply-template \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "templateId": "template-web-id",
    "subprojectId": "cm5sub456abc"
  }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "projectId": "cm5abc123xyz",
    "subprojectId": "cm5sub456abc",
    "tasksCreated": 8
  }
}`}</CodeBlock>
        </Section>

        <Section title="Behavior Notes">
          <ul className="list-disc list-inside text-sm text-muted-foreground space-y-1">
            <li>
              Columns are matched by name (case-insensitive). Unmatched template
              columns are created as new columns in the subproject.
            </li>
            <li>
              Tasks, subtasks, and assignees from the template are cloned into the
              matching columns.
            </li>
            <li>
              Template assignees (direct and department-based) are automatically
              added as project members.
            </li>
            <li>
              If a template task has{" "}
              <code className="bg-muted rounded px-1 py-0.5 text-xs">dueDays</code> set,
              the due date is calculated from the current date.
            </li>
          </ul>
        </Section>
      </Endpoint>

      {/* ── Step 4: Client Details & Quick Links ── */}
      <GroupHeader
        step={4}
        title="Update Client Details & Quick Links"
        description="Populate the project's Client Details tab (client info) and Quick Links tab (resource URLs). Each PATCH key is routed to the correct section automatically: business info → sectionData.frontPage, resource URLs → sectionData.quickLinks."
      />

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/overview"
        description="Get the full overview record. Client Details fields are returned inside data.sectionData.frontPage and resource URLs inside data.sectionData.quickLinks."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/projects/cm5abc123xyz/overview" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "id": "ov_abc",
    "projectId": "cm5abc123xyz",
    "sectionData": {
      "frontPage": {
        "clientName": "Acme Corp",
        "website": "https://acme.com",
        "businessPhone": "+1-555-000-0000"
      },
      "quickLinks": {
        "gmbUrl": "https://business.google.com/...",
        "ghlUrl": "https://app.magnetmarketingseo.com",
        "calendarLink": "https://cal.com/acme",
        "adviceLocalUrl": "https://app.advicelocal.com/..."
      }
    },
    "credentials": [ ... ],
    "checklist": [ ... ],
    "links": [ ... ]
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="PATCH"
        path="/api/ext/projects/{projectId}/overview"
        description="Update Client Details and Quick Links fields. Only provided keys are merged — omitted keys are left unchanged. Keys are routed to the correct section automatically."
      >
        <Section title="Client Details fields (stored under sectionData.frontPage)">
          <ParamTable
            params={[
              { name: "clientName",          type: "string", required: false, description: "Client / contact name" },
              { name: "projectType",          type: "string", required: false, description: "Type of project (e.g. Local SEO, PPC)" },
              { name: "website",              type: "string", required: false, description: "Client website URL" },
              { name: "companyName",          type: "string", required: false, description: "Legal company name" },
              { name: "businessAddress",      type: "string", required: false, description: "Full business address" },
              { name: "startDate",            type: "string", required: false, description: "Project start date (YYYY-MM-DD)" },
              { name: "businessEmail",        type: "string", required: false, description: "Primary business email" },
              { name: "serviceArea",          type: "string", required: false, description: "Geographic service area" },
              { name: "businessPhone",        type: "string", required: false, description: "Business phone number" },
              { name: "services",             type: "string", required: false, description: "Services offered (free text)" },
              { name: "businessDescription",  type: "string", required: false, description: "Short business description" },
            ]}
          />
        </Section>

        <Section title="Quick Links fields (stored under sectionData.quickLinks)">
          <ParamTable
            params={[
              { name: "clientPhotos",         type: "string", required: false, description: "URL to client photos folder (e.g. Google Drive)" },
              { name: "customReviewUrl",      type: "string", required: false, description: "Custom Google review link" },
              { name: "dashboardLink",        type: "string", required: false, description: "Dashboard / reporting URL" },
              { name: "gmbUrl",               type: "string", required: false, description: "Google Business Profile URL" },
              { name: "bingPlacesUrl",        type: "string", required: false, description: "Bing Places listing URL" },
              { name: "appleMapsUrl",         type: "string", required: false, description: "Apple Maps listing URL" },
              { name: "googleDriveUrl",       type: "string", required: false, description: "Project Google Drive folder URL" },
              { name: "ghlUrl",               type: "string", required: false, description: "GoHighLevel sub-account URL (defaults to https://app.magnetmarketingseo.com when blank)" },
              { name: "calendarLink",         type: "string", required: false, description: "Booking / calendar link" },
              { name: "adviceLocalUrl",       type: "string", required: false, description: "Advice Local listing dashboard URL" },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X PATCH https://your-domain.com/api/ext/projects/cm5abc123xyz/overview \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "clientName": "Acme Corp",
    "website": "https://acme.com",
    "businessPhone": "+1-555-000-0000",
    "serviceArea": "Springfield metro",
    "ghlUrl": "https://app.magnetmarketingseo.com",
    "calendarLink": "https://cal.com/acme"
  }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "frontPage": {
      "clientName": "Acme Corp",
      "website": "https://acme.com",
      "businessPhone": "+1-555-000-0000",
      "serviceArea": "Springfield metro"
    },
    "quickLinks": {
      "ghlUrl": "https://app.magnetmarketingseo.com",
      "calendarLink": "https://cal.com/acme"
    }
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Step 5: Social Media Audit ── */}
      <GroupHeader
        step={5}
        title="Social Media Audit"
        description="Read the project's Social Media Audit table — one row per social profile with live link, credentials, last-post date, audit checklist booleans, and notes."
      />

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/social-media-audit"
        description="Get the social media audit rows for a project. Boolean fields are normalized to true/false."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/projects/cm5abc123xyz/social-media-audit" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>

        <Section title="Response Row Fields">
          <ParamTable
            params={[
              { name: "platform",      type: "string",  required: false, description: "Social profile name (e.g. Facebook, Instagram, TikTok)" },
              { name: "liveLink",      type: "string",  required: false, description: "Public profile URL" },
              { name: "username",      type: "string",  required: false, description: "Username or email used for the account" },
              { name: "password",      type: "string",  required: false, description: "Account password (returned as plaintext — handle with care)" },
              { name: "lastPost",      type: "string",  required: false, description: "Free-text last-post indicator (e.g. \"2 months ago\", \"2025-04-13\")" },
              { name: "ghl",           type: "boolean", required: false, description: "Connected to GoHighLevel social planner?" },
              { name: "headerPhoto",   type: "boolean", required: false, description: "Header / cover photo set?" },
              { name: "profilePhoto",  type: "boolean", required: false, description: "Profile photo set?" },
              { name: "websiteFooter", type: "boolean", required: false, description: "Linked from the client website footer?" },
              { name: "correctInfo",   type: "boolean", required: false, description: "Business info (NAP, hours, services) correct on the profile?" },
              { name: "gmb",           type: "boolean", required: false, description: "Linked to / mirrored on Google Business Profile?" },
              { name: "signalGenius",  type: "boolean", required: false, description: "Tracked in Signal Genius?" },
              { name: "notes",         type: "string",  required: false, description: "Free-text audit notes" },
            ]}
          />
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "projectId": "cm5abc123xyz",
    "rows": [
      {
        "platform": "Facebook",
        "liveLink": "https://www.facebook.com/acme",
        "username": "social@acme.com",
        "password": "",
        "lastPost": "21 hrs ago",
        "ghl": true,
        "headerPhoto": true,
        "profilePhoto": true,
        "websiteFooter": true,
        "correctInfo": true,
        "gmb": true,
        "signalGenius": false,
        "notes": "Header photo still shows old brand name."
      }
    ]
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Forms tab ── */}
      <GroupHeader
        step={6}
        title="Forms (onboarding answers)"
        description="Read every onboarding answer the client submitted — each step's fields with its submitted value + per-step status. Grouped by origin: the shared General basics (business / goals / brand) first, then one group per purchased service (SEO / WEB / ADS)."
      />

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/forms"
        description="Get all onboarding form answers for a project. Leads with the General basics group (code GENERAL), then one group per service (SEO / WEB / ADS). Includes a completion summary and per-step status. Superset of the in-app Forms tab, which hides the General group."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/projects/cm5abc123xyz/forms" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "projectId": "cm5abc123xyz",
    "projectName": "Acme Corp",
    "services": [
      { "code": "SEO", "label": "SEO Services", "packageKey": "omni-presence", "packageLabel": "Omni Presence" }
    ],
    "completion": { "completedSections": 6, "totalSections": 8, "pct": 75 },
    "groups": [
      {
        "code": "GENERAL",
        "label": "General",
        "packageKey": null,
        "packageLabel": null,
        "steps": [
          {
            "key": "business-basics",
            "title": "Business basics",
            "description": "The essentials so we can set up your account correctly.",
            "status": "COMPLETED",
            "fields": [
              { "key": "companyName", "label": "Business name", "type": "text", "value": "Acme Corp" },
              { "key": "website", "label": "Website", "type": "url", "value": "https://acme.com" }
            ]
          }
        ]
      },
      {
        "code": "SEO",
        "label": "SEO Services",
        "packageKey": "omni-presence",
        "packageLabel": "Omni Presence",
        "steps": [
          {
            "key": "seo-profile",
            "title": "Business profile",
            "description": "Helps us size the opportunity and prioritize.",
            "status": "COMPLETED",
            "fields": [
              { "key": "seoAnnualRevenue", "label": "Annual revenue", "type": "select", "value": "$1M–$5M" },
              { "key": "seoCurrentCrm", "label": "Current CRM", "type": "text", "value": "HighLevel" }
            ]
          }
        ]
      }
    ]
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="PATCH"
        path="/api/ext/projects/{projectId}/forms"
        description="Import / write onboarding answers from a flat map of field keys to values (under 'answers'). Use GET first to discover the field keys, then map your source data onto them. Each field is routed to its step and MERGED into that step's existing answers (a partial write never clobbers untouched fields); touched steps are marked COMPLETED and the team's Overview + client record re-sync. Unknown field keys reject the whole batch."
      >
        <Section title="Request Body (JSON)">
          <CodeBlock>{`{
  "answers": {
    "companyName": "Acme Corp",
    "website": "https://acme.com",
    "seoCurrentCrm": "HighLevel",
    "seoCollectsContacts": true
  }
}`}</CodeBlock>
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X PATCH https://your-domain.com/api/ext/projects/cm5abc123xyz/forms \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{ "answers": { "companyName": "Acme Corp", "seoCurrentCrm": "HighLevel" } }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "projectId": "cm5abc123xyz",
    "fieldsWritten": 2,
    "updatedSteps": [
      { "key": "business-basics", "title": "Business basics", "status": "COMPLETED" },
      { "key": "seo-profile", "title": "Business profile", "status": "COMPLETED" }
    ],
    "completion": { "completedSections": 7, "totalSections": 8, "pct": 88 }
  }
}`}</CodeBlock>
        </Section>

        <Section title="Unknown field keys (400)">
          <CodeBlock>{`{
  "success": false,
  "error": "Unknown field key(s): foo, bar. Call get_project_forms to see the valid field keys for this project.",
  "unknownFields": ["foo", "bar"]
}`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Step 7: Drive Folder ── */}
      <GroupHeader
        step={7}
        title="Google Drive Folder"
        description="Link a Google Drive folder to the project so file uploads go to Drive instead of local storage."
      />

      <Endpoint
        method="PUT"
        path="/api/ext/projects/{projectId}/drive-folder"
        description="Set or update the Google Drive folder for a project."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              {
                name: "folderUrl",
                type: "string",
                required: true,
                description: "Google Drive folder URL (e.g. https://drive.google.com/drive/folders/1ABC...)",
              },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X PUT https://your-domain.com/api/ext/projects/cm5abc123xyz/drive-folder \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "folderUrl": "https://drive.google.com/drive/folders/1MGA__bGE4N28zxP7wsIYd"
  }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "projectId": "cm5abc123xyz",
    "folderId": "1MGA__bGE4N28zxP7wsIYd",
    "folderName": "Project Files"
  }
}`}</CodeBlock>
        </Section>

        <Section title="Notes">
          <ul className="list-disc list-inside text-sm text-muted-foreground space-y-1">
            <li>Google Drive must be configured on the server (requires OAuth credentials).</li>
            <li>The folder is validated before saving — it must exist and be accessible by the service account.</li>
            <li>Once set, file attachments uploaded to tasks in this project will go to the Drive folder.</li>
          </ul>
        </Section>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/drive-folder"
        description="Get the current Google Drive folder configured for a project."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/projects/cm5abc123xyz/drive-folder" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "projectId": "cm5abc123xyz",
    "folderId": "1MGA__bGE4N28zxP7wsIYd",
    "folderUrl": "https://drive.google.com/drive/folders/1MGA__bGE4N28zxP7wsIYd"
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="DELETE"
        path="/api/ext/projects/{projectId}/drive-folder"
        description="Remove the Google Drive folder configuration. Future file uploads will fall back to local storage."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl -X DELETE "https://your-domain.com/api/ext/projects/cm5abc123xyz/drive-folder" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "projectId": "cm5abc123xyz",
    "message": "Drive folder removed"
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Step 7: Tasks ── */}
      <GroupHeader
        step={8}
        title="Tasks"
        description="Create, read, update, and delete tasks within a subproject. Supports all task fields including assignees, departments, priority, due date, and column placement."
      />

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/subprojects/{subprojectId}/tasks"
        description="List all tasks in a subproject, ordered by column position then task position."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/projects/cm5abc123xyz/subprojects/cm5sub456abc/tasks" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": [
    {
      "id": "task_123",
      "title": "Write homepage copy",
      "description": "SEO-optimised copy for hero section",
      "priority": "HIGH",
      "dueDate": "2026-04-15T00:00:00.000Z",
      "position": 0,
      "column": { "id": "col1", "name": "To Do" },
      "assignees": [{ "id": "user1", "name": "Jane Doe", "email": "jane@example.com", "image": null }],
      "departments": [{ "id": "dept1", "name": "Content" }],
      "subtasks": [],
      "creator": { "id": "user0", "name": "Admin", "email": "admin@example.com" }
    }
  ]
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="POST"
        path="/api/ext/projects/{projectId}/subprojects/{subprojectId}/tasks"
        description="Create a new task in a subproject. The task is appended to the bottom of the target column."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              { name: "title", type: "string", required: true, description: "Task title" },
              { name: "description", type: "string", required: false, description: "Task description" },
              { name: "priority", type: "string", required: false, description: "LOW | MEDIUM | HIGH | URGENT (default: MEDIUM)" },
              { name: "dueDate", type: "string (ISO)", required: false, description: "Due date e.g. 2026-04-15T00:00:00Z" },
              { name: "columnId", type: "string", required: false, description: "Target column ID. If omitted, uses first column by position" },
              { name: "columnName", type: "string", required: false, description: "Target column by name (case-insensitive). Ignored if columnId is provided" },
              { name: "assigneeIds", type: "string[]", required: false, description: "User IDs to assign to this task" },
              { name: "departmentIds", type: "string[]", required: false, description: "Department IDs to link to this task" },
            ]}
          />
        </Section>
        <Section title="Example Request">
          <CodeBlock>{`curl -X POST https://your-domain.com/api/ext/projects/cm5abc123xyz/subprojects/cm5sub456abc/tasks \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "Write homepage copy",
    "description": "SEO-optimised copy for the hero section",
    "priority": "HIGH",
    "dueDate": "2026-04-15T00:00:00Z",
    "columnName": "To Do",
    "assigneeIds": ["user_id_1"],
    "departmentIds": ["dept_content_id"]
  }'`}</CodeBlock>
        </Section>
        <Section title="Success Response (201)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "id": "task_123",
    "title": "Write homepage copy",
    "priority": "HIGH",
    "dueDate": "2026-04-15T00:00:00.000Z",
    "column": { "id": "col1", "name": "To Do" },
    "assignees": [{ "id": "user_id_1", "name": "Jane Doe", "email": "jane@example.com" }],
    "departments": [{ "id": "dept_content_id", "name": "Content" }],
    "subtasks": []
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/subprojects/{subprojectId}/tasks/{taskId}"
        description="Get a single task with full details including subtasks, assignees, departments, and creator."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/projects/cm5abc123xyz/subprojects/cm5sub456abc/tasks/task_123" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="PATCH"
        path="/api/ext/projects/{projectId}/subprojects/{subprojectId}/tasks/{taskId}"
        description="Update any combination of task fields. Only provided fields are changed. assigneeIds and departmentIds fully replace existing values (pass [] to clear)."
      >
        <Section title="Request Body (JSON — all fields optional)">
          <ParamTable
            params={[
              { name: "title", type: "string", required: false, description: "New task title" },
              { name: "description", type: "string | null", required: false, description: "New description (pass null to clear)" },
              { name: "priority", type: "string", required: false, description: "LOW | MEDIUM | HIGH | URGENT" },
              { name: "dueDate", type: "string | null (ISO)", required: false, description: "New due date (pass null to clear)" },
              { name: "columnId", type: "string", required: false, description: "Move task to this column ID" },
              { name: "columnName", type: "string", required: false, description: "Move task to column by name (case-insensitive)" },
              { name: "assigneeIds", type: "string[]", required: false, description: "Fully replace assignees (pass [] to remove all)" },
              { name: "departmentIds", type: "string[]", required: false, description: "Fully replace departments (pass [] to remove all)" },
            ]}
          />
        </Section>
        <Section title="Example Request">
          <CodeBlock>{`curl -X PATCH https://your-domain.com/api/ext/projects/cm5abc123xyz/subprojects/cm5sub456abc/tasks/task_123 \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "priority": "URGENT",
    "columnName": "In Progress",
    "assigneeIds": ["user_id_1", "user_id_2"]
  }'`}</CodeBlock>
        </Section>
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": { "id": "task_123", "title": "Write homepage copy", "priority": "URGENT", ... }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="DELETE"
        path="/api/ext/projects/{projectId}/subprojects/{subprojectId}/tasks/{taskId}"
        description="Delete a task and all its subtasks, comments, and attachments (cascade)."
      >
        <Section title="Success Response (200)">
          <CodeBlock>{`{ "success": true, "data": { "id": "task_123" } }`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Step 8: Subtasks ── */}
      <GroupHeader
        step={9}
        title="Subtasks"
        description="Create, read, update, and delete subtasks within a task. Supports title, description, completion status, and a single assignee."
      />

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/subprojects/{subprojectId}/tasks/{taskId}/subtasks"
        description="List all subtasks for a task, ordered by position."
      >
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": [
    {
      "id": "sub_abc",
      "title": "Research competitors",
      "description": null,
      "completed": false,
      "position": 0,
      "assigneeId": "user_id_1",
      "assignee": { "id": "user_id_1", "name": "Jane Doe", "email": "jane@example.com" }
    }
  ]
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="POST"
        path="/api/ext/projects/{projectId}/subprojects/{subprojectId}/tasks/{taskId}/subtasks"
        description="Create a new subtask. Appended to the bottom of the task's subtask list."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              { name: "title", type: "string", required: true, description: "Subtask title" },
              { name: "description", type: "string", required: false, description: "Optional description" },
              { name: "completed", type: "boolean", required: false, description: "Initial completion state (default: false)" },
              { name: "assigneeId", type: "string", required: false, description: "User ID of the single assignee" },
            ]}
          />
        </Section>
        <Section title="Example Request">
          <CodeBlock>{`curl -X POST https://your-domain.com/api/ext/projects/cm5abc123xyz/subprojects/cm5sub456abc/tasks/task_123/subtasks \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "Research competitors",
    "assigneeId": "user_id_1"
  }'`}</CodeBlock>
        </Section>
        <Section title="Success Response (201)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "id": "sub_abc",
    "title": "Research competitors",
    "completed": false,
    "position": 0,
    "assigneeId": "user_id_1",
    "assignee": { "id": "user_id_1", "name": "Jane Doe", "email": "jane@example.com" }
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="PATCH"
        path="/api/ext/projects/{projectId}/subprojects/{subprojectId}/tasks/{taskId}/subtasks/{subtaskId}"
        description="Update a subtask. Only provided fields are changed."
      >
        <Section title="Request Body (JSON — all fields optional)">
          <ParamTable
            params={[
              { name: "title", type: "string", required: false, description: "New subtask title" },
              { name: "description", type: "string | null", required: false, description: "New description (pass null to clear)" },
              { name: "completed", type: "boolean", required: false, description: "Mark as complete or incomplete" },
              { name: "assigneeId", type: "string | null", required: false, description: "Assign to a user ID (pass null to unassign)" },
            ]}
          />
        </Section>
        <Section title="Example Request">
          <CodeBlock>{`curl -X PATCH https://your-domain.com/api/ext/projects/cm5abc123xyz/subprojects/cm5sub456abc/tasks/task_123/subtasks/sub_abc \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{ "completed": true }'`}</CodeBlock>
        </Section>
        <Section title="Success Response (200)">
          <CodeBlock>{`{ "success": true, "data": { "id": "sub_abc", "completed": true, ... } }`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="DELETE"
        path="/api/ext/projects/{projectId}/subprojects/{subprojectId}/tasks/{taskId}/subtasks/{subtaskId}"
        description="Delete a subtask permanently."
      >
        <Section title="Success Response (200)">
          <CodeBlock>{`{ "success": true, "data": { "id": "sub_abc" } }`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Step 9: Progress ── */}
      <GroupHeader
        step={10}
        title="Project & Board Progress"
        description="Get completion stats for a project or individual board. Tasks in columns marked as done (Mark as done column in the board's column menu) are counted as completed."
      />

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/progress"
        description="Overall progress across all boards — task counts, completion percentage, and subtask stats."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/projects/cm5abc123xyz/progress" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "projectId": "cm5abc123xyz",
    "name": "Acme Corp Website",
    "totals": { "tasks": 45, "completedTasks": 28, "percent": 62, "subtasks": 120, "completedSubtasks": 85 },
    "subprojects": [
      {
        "id": "cm5sub456abc",
        "name": "Design Phase",
        "totalTasks": 15,
        "completedTasks": 8,
        "progressPercent": 53,
        "columns": [{ "name": "To Do", "taskCount": 3 }, { "name": "In Progress", "taskCount": 4 }, { "name": "Done", "taskCount": 8 }],
        "subtasks": { "total": 42, "completed": 28, "percent": 67 }
      }
    ]
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/subprojects/{subprojectId}/progress"
        description="Detailed progress for a single board, including the list of completed tasks."
      >
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "id": "cm5sub456abc",
    "name": "Design Phase",
    "totalTasks": 15,
    "completedTasks": 8,
    "progressPercent": 53,
    "columns": [{ "name": "To Do", "taskCount": 3 }, { "name": "Done", "taskCount": 8 }],
    "subtasks": { "total": 42, "completed": 28, "percent": 67 },
    "completedTaskList": [
      { "id": "task_1", "title": "Homepage wireframes", "priority": "HIGH", "dueDate": null, "column": "Done" }
    ]
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Step 10: Task Attachments ── */}
      <GroupHeader
        step={11}
        title="Task Attachments"
        description="List files attached to a specific task (uploaded via the task modal)."
      />

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/subprojects/{subprojectId}/tasks/{taskId}/attachments"
        description="Returns all file attachments on a task with uploader info and storage details."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/projects/cm5abc/subprojects/cm5sub/tasks/task_123/attachments" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": [
    {
      "id": "att_abc",
      "originalName": "brief.pdf",
      "mimeType": "application/pdf",
      "size": 204800,
      "url": "/api/files/uuid-filename.pdf",
      "storageType": "google_drive",
      "driveFileId": "1abc...",
      "createdAt": "2026-03-01T10:00:00.000Z",
      "uploadedBy": { "id": "user1", "name": "Jane Doe", "email": "jane@example.com" }
    }
  ]
}`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Step 11: Chat Files ── */}
      <GroupHeader
        step={12}
        title="Chat Files"
        description="List files shared in the project's chat messages."
      />

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/chat-files"
        description="Returns all file attachments from project chat messages, with the message author and timestamp."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/projects/cm5abc123xyz/chat-files" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": [
    {
      "id": "chatatt_abc",
      "originalName": "logo.png",
      "mimeType": "image/png",
      "size": 51200,
      "url": "/api/files/logo-uuid.png",
      "storageType": "local",
      "driveFileId": null,
      "message": {
        "id": "msg_123",
        "createdAt": "2026-03-10T14:30:00.000Z",
        "author": { "id": "user2", "name": "John Smith", "email": "john@example.com" }
      }
    }
  ]
}`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Step 12: Drive Files ── */}
      <GroupHeader
        step={13}
        title="Google Drive Folder Files"
        description="List and search files directly in the project's linked Google Drive folder. Requires Google Drive to be configured on the server."
      />

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/drive-files"
        description="List all files in the project's Google Drive folder, ordered by most recently modified. Add ?q=search to filter by filename."
      >
        <Section title="Query Parameters">
          <ParamTable
            params={[
              { name: "q", type: "string", required: false, description: "Search term — filters results to files whose name contains this value" },
            ]}
          />
        </Section>
        <Section title="Example Requests">
          <CodeBlock>{`# List all files
curl "https://your-domain.com/api/ext/projects/cm5abc123xyz/drive-files" \\
  -H "Authorization: Bearer mm_your_api_key_here"

# Search for files containing "logo"
curl "https://your-domain.com/api/ext/projects/cm5abc123xyz/drive-files?q=logo" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": [
    {
      "id": "1abc...",
      "name": "Homepage Design.fig",
      "mimeType": "application/octet-stream",
      "webViewLink": "https://drive.google.com/file/d/1abc.../view",
      "size": "2048000",
      "modifiedTime": "2026-03-15T09:00:00.000Z"
    }
  ],
  "meta": { "folderId": "1MGA...", "query": null, "count": 12 }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Templates Library ── */}
      <GroupHeader
        step={14}
        title="Templates Library"
        description="Reusable column + task scaffolds applied to subprojects via Step 3. Create, list, and read templates without going through the UI."
      />

      <Endpoint
        method="POST"
        path="/api/ext/templates"
        description="Create a project template in one nested call. Columns default to To Do / In Progress / Done. Tasks reference columns by name (case-insensitive)."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              { name: "name", type: "string", required: true, description: "Template name" },
              { name: "createdById", type: "string", required: true, description: "User ID that owns the template (must exist and be active)" },
              { name: "description", type: "string", required: false, description: "Template description" },
              { name: "columns", type: "object[]", required: false, description: "Array of { name, color? } — defaults to To Do / In Progress / Done if omitted" },
              { name: "tasks", type: "object[]", required: false, description: "Tasks to seed the template with — see Task fields below" },
            ]}
          />
        </Section>

        <Section title="Task fields (per item in tasks[])">
          <ParamTable
            params={[
              { name: "title", type: "string", required: true, description: "Task title" },
              { name: "columnName", type: "string", required: true, description: "Must match a column in this template (case-insensitive)" },
              { name: "description", type: "string", required: false, description: "Task description" },
              { name: "priority", type: "string", required: false, description: "LOW | MEDIUM | HIGH | URGENT (default: MEDIUM)" },
              { name: "dueDays", type: "number", required: false, description: "Days from apply-time when the due date should land" },
              { name: "assigneeIds", type: "string[]", required: false, description: "User IDs assigned to this task" },
              { name: "departmentIds", type: "string[]", required: false, description: "Department IDs — members folded in at apply-time" },
              { name: "defaultEmailTemplateId", type: "string", required: false, description: "Per-task email template default" },
              { name: "subtasks", type: "object[]", required: false, description: "Array of { title, description?, assigneeId?, links?: [{ url, title? }] }" },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X POST https://your-domain.com/api/ext/templates \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "SEO Onboarding",
    "description": "Standard 30-day onboarding for new local SEO clients",
    "createdById": "clxyz123",
    "columns": [
      { "name": "Backlog", "color": "#6366f1" },
      { "name": "In Progress", "color": "#f59e0b" },
      { "name": "Done", "color": "#22c55e" }
    ],
    "tasks": [
      {
        "title": "Audit GMB profile",
        "columnName": "Backlog",
        "priority": "HIGH",
        "dueDays": 3,
        "assigneeIds": ["clxyz456"],
        "departmentIds": ["dept_seo"],
        "subtasks": [
          {
            "title": "Verify NAP across listings",
            "links": [
              { "url": "https://app.advicelocal.com/...", "title": "Advice Local dashboard" }
            ]
          }
        ]
      }
    ]
  }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (201)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "templateId": "tmpl_abc",
    "name": "SEO Onboarding",
    "columnCount": 3,
    "taskCount": 1
  }
}`}</CodeBlock>
        </Section>

        <Section title="Behavior Notes">
          <ul className="list-disc list-inside text-sm text-muted-foreground space-y-1">
            <li>
              A task whose <code className="bg-muted rounded px-1 py-0.5 text-xs">columnName</code> does
              not match any column in this template causes a <code className="bg-muted rounded px-1 py-0.5 text-xs">400</code>.
            </li>
            <li>
              The whole template (columns + tasks + subtasks + links) is created in a single transaction —
              partial template state never leaks on failure.
            </li>
            <li>
              <code className="bg-muted rounded px-1 py-0.5 text-xs">assigneeIds</code> /{" "}
              <code className="bg-muted rounded px-1 py-0.5 text-xs">departmentIds</code> /{" "}
              <code className="bg-muted rounded px-1 py-0.5 text-xs">defaultEmailTemplateId</code> are
              validated by foreign-key constraints — passing unknown IDs causes a <code className="bg-muted rounded px-1 py-0.5 text-xs">500</code>.
            </li>
          </ul>
        </Section>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/api/ext/templates?q={query}&limit={limit}"
        description="Search templates by name (substring, case-insensitive). When q is empty, returns the most recently updated templates."
      >
        <Section title="Query Parameters">
          <ParamTable
            params={[
              { name: "q", type: "string", required: false, description: "Substring match against template name" },
              { name: "limit", type: "number", required: false, description: "Max results to return (1–100, default 20)" },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/templates?q=onboarding" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": [
    {
      "id": "tmpl_abc",
      "name": "SEO Onboarding",
      "description": "Standard 30-day onboarding for new local SEO clients",
      "createdAt": "2026-06-01T00:00:00.000Z",
      "updatedAt": "2026-06-09T12:00:00.000Z",
      "createdBy": { "id": "clxyz123", "name": "Jane Smith", "email": "jane@example.com" },
      "columnCount": 3,
      "taskCount": 8
    }
  ]
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/api/ext/templates/{templateId}"
        description="Fetch a single template with the full column + task + subtask + link tree."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/templates/tmpl_abc" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "id": "tmpl_abc",
    "name": "SEO Onboarding",
    "description": "Standard 30-day onboarding for new local SEO clients",
    "createdAt": "2026-06-01T00:00:00.000Z",
    "updatedAt": "2026-06-09T12:00:00.000Z",
    "createdBy": { "id": "clxyz123", "name": "Jane Smith", "email": "jane@example.com" },
    "columns": [
      { "id": "tcol_1", "name": "Backlog", "color": "#6366f1", "position": 0 }
    ],
    "tasks": [
      {
        "id": "ttask_1",
        "title": "Audit GMB profile",
        "priority": "HIGH",
        "dueDays": 3,
        "columnId": "tcol_1",
        "templateId": "tmpl_abc",
        "assignees": [{ "id": "clxyz456", "name": "John Doe", "email": "john@example.com" }],
        "departments": [{ "id": "dept_seo", "name": "SEO" }],
        "subtasks": [
          {
            "id": "tsub_1",
            "title": "Verify NAP across listings",
            "position": 0,
            "links": [
              { "id": "tlink_1", "url": "https://app.advicelocal.com/...", "title": "Advice Local dashboard", "position": 0 }
            ]
          }
        ]
      }
    ]
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Email Templates Library ── */}
      <GroupHeader
        step={15}
        title="Email Templates Library"
        description="Reusable per-task email templates. Body is markdown with {{variables}} substituted per task at send-time. Templates can be pre-attached to a task via defaultEmailTemplateId so the 'Email client' button flips to 'Send completion email'."
      />

      <Endpoint
        method="POST"
        path="/api/ext/email-templates"
        description="Create an email template. Supported body variables: {{task_title}}, {{task_description}}, {{task_url}}, {{client_name}}, {{client_first_name}}, {{agency_name}}. Unknown tokens are left as-is."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              { name: "name", type: "string", required: true, description: "Template name (1–120 chars)" },
              { name: "subject", type: "string", required: true, description: "Email subject line (1–250 chars)" },
              { name: "bodyMarkdown", type: "string", required: true, description: "Markdown body — supports {{variables}} listed above" },
              { name: "createdById", type: "string", required: true, description: "User ID that owns the template (must exist and be active)" },
              { name: "description", type: "string", required: false, description: "Internal description shown in the picker" },
              { name: "enabled", type: "boolean", required: false, description: "Whether the template appears in pickers (default: true)" },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X POST https://your-domain.com/api/ext/email-templates \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "Audit complete",
    "description": "Sent when a GMB audit task is closed",
    "subject": "Your {{task_title}} is done",
    "bodyMarkdown": "Hi {{client_first_name}},\\n\\nWe finished **{{task_title}}**.\\n\\n{{task_description}}\\n\\nView details: {{task_url}}\\n\\n— {{agency_name}}",
    "createdById": "clxyz123",
    "enabled": true
  }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (201)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "id": "etmpl_abc",
    "name": "Audit complete",
    "subject": "Your {{task_title}} is done",
    "enabled": true
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/api/ext/email-templates?q={query}&limit={limit}&enabled=true|false"
        description="Search email templates by name (substring, case-insensitive). Defaults to enabled-only; pass enabled=false to include disabled templates too."
      >
        <Section title="Query Parameters">
          <ParamTable
            params={[
              { name: "q", type: "string", required: false, description: "Substring match against template name" },
              { name: "limit", type: "number", required: false, description: "Max results to return (1–100, default 20)" },
              { name: "enabled", type: "boolean", required: false, description: "Default true. Set to false to include disabled templates" },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/email-templates?q=audit" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": [
    {
      "id": "etmpl_abc",
      "name": "Audit complete",
      "description": "Sent when a GMB audit task is closed",
      "subject": "Your {{task_title}} is done",
      "enabled": true,
      "createdAt": "2026-06-01T00:00:00.000Z",
      "updatedAt": "2026-06-09T12:00:00.000Z",
      "createdBy": { "id": "clxyz123", "name": "Jane Smith", "email": "jane@example.com" },
      "sendCount": 14
    }
  ]
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/api/ext/email-templates/{id}"
        description="Fetch a single email template including the full bodyMarkdown."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/email-templates/etmpl_abc" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "id": "etmpl_abc",
    "name": "Audit complete",
    "description": "Sent when a GMB audit task is closed",
    "subject": "Your {{task_title}} is done",
    "bodyMarkdown": "Hi {{client_first_name}},\\n\\nWe finished **{{task_title}}**.\\n\\n{{task_description}}\\n\\nView details: {{task_url}}\\n\\n— {{agency_name}}",
    "enabled": true,
    "createdAt": "2026-06-01T00:00:00.000Z",
    "updatedAt": "2026-06-09T12:00:00.000Z",
    "createdBy": { "id": "clxyz123", "name": "Jane Smith", "email": "jane@example.com" },
    "sendCount": 14
  }
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="GET"
        path="/api/ext/whatsapp/clients"
        description="List all clients whose linked project has a WhatsApp group configured. Use this to translate a client name into the clientId needed for the send endpoint. Ordered alphabetically by client name."
      >
        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/whatsapp/clients" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "ok": true,
  "clients": [
    {
      "clientId": "cln_abc",
      "clientName": "Acme Corp",
      "projectId": "prj_xyz",
      "projectName": "Acme SEO",
      "groupName": "Acme Support",
      "groupJid": "12345@g.us",
      "provider": "whapi"
    }
  ]
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="POST"
        path="/api/ext/whatsapp/send-message"
        description="Send a text message to a client's linked WhatsApp group. Provide either clientId (from the Agents module) OR projectId; both accepted, but must resolve to the same group. Rate-limited to 3 sends/min and 20 sends/hour per client. Attribution is fixed to the API key creator ('{keyCreator.name} (via Claude Code)')."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              { name: "clientId", type: "string", required: false, description: "Client ID from the Agents module. Either this or projectId is required." },
              { name: "projectId", type: "string", required: false, description: "Project ID. Either this or clientId is required. When both are provided they must resolve to the same WhatsApp group." },
              { name: "body", type: "string", required: true, description: "Message body (1–4000 chars). Supports @<phone> mentions (auto-extracted)." },
              { name: "mentions", type: "string[]", required: false, description: "Optional explicit list of phone numbers (no @ prefix) to mention" },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X POST https://your-domain.com/api/ext/whatsapp/send-message \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "clientId": "cln_abc",
    "body": "Weekly summary: shipped feature X, in progress on Y."
  }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "ok": true,
  "messageId": "wa_row_...",
  "groupName": "Acme Support"
}`}</CodeBlock>
        </Section>

        <Section title="Error Responses">
          <CodeBlock>{`// 400 — validation / target errors
{ "ok": false, "error": "Provide either clientId or projectId", "code": "MISSING_TARGET" }
{ "ok": false, "error": "Client not found", "code": "NOT_FOUND" }
{ "ok": false, "error": "Project has no WhatsApp group linked", "code": "NO_GROUP" }
{ "ok": false, "error": "clientId and projectId resolve to different groups", "code": "AMBIGUOUS" }
{ "ok": false, "error": "Message body is empty", "code": "BAD_BODY" }

// 429 — rate limit exceeded (retryAfterSec included)
{ "ok": false, "error": "Rate limit: 3/min exceeded. Retry after 42s.", "code": "RATE_LIMIT", "retryAfterSec": 42 }

// 502 — Whapi upstream failure
{ "ok": false, "error": "Whapi 500 …", "code": "SEND_FAILED" }`}</CodeBlock>
        </Section>
      </Endpoint>

      </div>
      )}

      {tab === "mcp" && (
      <div className="space-y-8">
      {/* ── MCP Server ── */}
      <div className="rounded-lg border p-5 space-y-4 bg-primary/5 border-primary/20">
        <h3 className="text-lg font-semibold">MCP Server (Claude AI Integration)</h3>
        <p className="text-sm text-muted-foreground">
          MM Tracker exposes an MCP (Model Context Protocol) server at{" "}
          <code className="bg-muted rounded px-1.5 py-0.5 text-xs">/api/mcp</code>.
          Connect Claude AI to manage tasks, check progress, and query files conversationally.
          Works with <strong>Claude.ai online</strong>, Claude Desktop, and Claude Code.
        </p>
        <div className="grid gap-4 sm:grid-cols-3 text-sm">
          <div className="rounded-md border p-3 space-y-1">
            <p className="font-medium">Claude.ai (online)</p>
            <p className="text-muted-foreground text-xs">Settings → Integrations → Add MCP Server → paste URL + API key</p>
          </div>
          <div className="rounded-md border p-3 space-y-1">
            <p className="font-medium">Claude Desktop</p>
            <p className="text-muted-foreground text-xs">Add to <code className="bg-muted rounded px-1 py-0.5 text-xs">claude_desktop_config.json</code></p>
          </div>
          <div className="rounded-md border p-3 space-y-1">
            <p className="font-medium">Claude Code</p>
            <p className="text-muted-foreground text-xs">Run <code className="bg-muted rounded px-1 py-0.5 text-xs">/mcp add --name mm-tracker --url ...</code></p>
          </div>
        </div>
        <CodeBlock>{`// claude_desktop_config.json
{
  "mcpServers": {
    "mm-tracker": {
      "url": "https://your-app.railway.app/api/mcp",
      "headers": { "Authorization": "Bearer mm_your_api_key_here" }
    }
  }
}`}</CodeBlock>
        <div>
          <p className="text-sm font-medium mb-2">Available tools (65)</p>
          <p className="text-xs text-muted-foreground mb-3">
            <span className="inline-flex items-center gap-1"><span className="text-[10px] font-semibold rounded px-1 py-0.5 bg-muted text-muted-foreground ring-1 ring-inset ring-border/50">R</span> read-only</span>
            {" · "}
            <span className="inline-flex items-center gap-1"><span className="text-[10px] font-semibold rounded px-1 py-0.5 bg-amber-500/15 text-amber-600 dark:text-amber-400 ring-1 ring-inset ring-amber-500/25">W</span> writes data</span>
          </p>
          <div className="space-y-4">
            {[
              { category: "Projects & boards", tools: [
                ["search_projects", "R", "Search projects by name → id, name, owner"],
                ["get_project", "R", "Full project details incl. members, departments, GHL location, agency"],
                ["list_subprojects", "R", "List boards (subprojects) in a project"],
                ["create_subproject", "W", "Create a board — default columns or from a template"],
                ["apply_template", "W", "Apply a template's columns/tasks to an existing board"],
                ["get_project_progress", "R", "Project-wide completion stats (client reports)"],
                ["get_subproject_progress", "R", "Per-board completion + completed-task list"],
              ]},
              { category: "Tasks & subtasks", tools: [
                ["list_tasks", "R", "List tasks in a board (optional column filter)"],
                ["get_task", "R", "Full task incl. subtasks, assignees, attachments"],
                ["create_task", "W", "Create a task in a board"],
                ["update_task", "W", "Update any task field (title, priority, due, column, assignees)"],
                ["create_subtask", "W", "Add a subtask to a task"],
                ["update_subtask", "W", "Complete / rename / reassign a subtask"],
                ["list_completed_tasks", "R", "All completed tasks across a project"],
              ]},
              { category: "Files", tools: [
                ["list_task_attachments", "R", "Files attached to a task"],
                ["list_chat_files", "R", "Files shared in project chat"],
                ["list_drive_files", "R", "Files in the linked Google Drive folder"],
                ["search_drive_files", "R", "Search Drive files by name"],
              ]},
              { category: "Client details & onboarding", tools: [
                ["list_agencies", "R", "Agencies a client can belong to (Magnet + white-label partners)"],
                ["create_client_project", "W", "Create a client + project under a named agency (agencyId required); never contacts the client"],
                ["get_project_overview", "R", "Client Details — website, contacts, keywords, credentials"],
                ["assign_project_client", "W", "Magnet clients only: assign a client by email (find-or-create + link)"],
                ["set_project_services", "W", "Add purchased services (drives the onboarding wizard)"],
                ["list_project_services", "R", "List a project's purchased service codes"],
                ["get_project_forms", "R", "All onboarding answers — fields + values + status, per service"],
                ["set_project_form_answers", "W", "Import/write onboarding answers from a fieldKey → value map"],
              ]},
              { category: "Templates", tools: [
                ["create_template", "W", "Create a reusable project template (columns + tasks)"],
                ["create_email_template", "W", "Create a per-task email template (markdown + {{vars}})"],
              ]},
              { category: "Analytics (reporting dashboard)", tools: [
                ["search_analytics_clients", "R", "Find analytics clients by name → magnetClientId"],
                ["get_client_kpis", "R", "Headline KPIs — spend, leads, calls, sessions, clicks (+ deltas)"],
                ["get_client_platform_report", "R", "Per-platform breakdown — FB, Google Ads, LSA, GHL, GSC, Bing, GA, LLM"],
              ]},
              { category: "WhatsApp", tools: [
                ["send_whatsapp_message", "W", "Send a text to a client's WhatsApp group (rate-limited)"],
                ["list_clients_with_whatsapp", "R", "List clients whose project has a WhatsApp group"],
                ["read_whatsapp_messages", "R", "Read a client's WhatsApp group messages (filters + paging)"],
              ]},
              { category: "SEO — SERP & forum mentions", tools: [
                ["serp_search", "R", "Run a Google SERP query → organic results"],
                ["list_forum_mentions", "R", "Already-seen forum threads for a client (dedup)"],
                ["log_forum_mention", "W", "Persist one new forum recommendation-ask thread"],
              ]},
              { category: "Client accounts & site health", tools: [
                ["get_client_account", "R", "Resolve a clientAccountId → business name, website, projectId, Drive"],
                ["update_client_details", "W", "Update a client's contact name, email, phone, address, service area, website, Drive link"],
                ["set_project_status", "W", "Change a project's status (ONBOARDING / IN_PROGRESS / IN_REVIEW / COMPLETED / CANCELED), e.g. cancel a project"],
                ["get_client_ai_context", "R", "Read a client's AI Context (Client Brain) sections + updatedAt; credentials never returned"],
                ["update_client_ai_context", "W", "Append to / replace AI Context sections (fixed or custom); optimistic check via expectedUpdatedAt"],
                ["get_site_health", "R", "PageSpeed / Core Web Vitals for a URL (mobile/desktop)"],
              ]},
              { category: "HighLevel CRM (ghl_*) — read-only, take a locationId", tools: [
                ["ghl_list_locations", "R", "Connected sub-accounts + their linked project/client"],
                ["ghl_get_location", "R", "One sub-account's details"],
                ["ghl_search_contacts", "R", "Search contacts by name/email/phone"],
                ["ghl_get_contact", "R", "One contact's full record"],
                ["ghl_get_pipelines", "R", "Opportunity pipelines + stages"],
                ["ghl_search_opportunities", "R", "Search deals (pipeline / status / text)"],
                ["ghl_list_conversations", "R", "Message threads, newest first"],
                ["ghl_get_conversation_messages", "R", "Messages in one thread"],
                ["ghl_list_calendar_events", "R", "Calendar appointments in a date window"],
              ]},
              { category: "Photo Optimization (automation)", tools: [
                ["photo_run_context", "R", "Client services, locations, per-run limit + new Drive photos to judge"],
                ["photo_preview", "R", "One candidate photo as an image + near-duplicate check"],
                ["photo_submit", "W", "Submit picks/held/rejected — the app optimizes, uploads, publishes or queues"],
              ]},
              { category: "SEO Autopilot (automation)", tools: [
                ["seo_fix_run_context", "R", "A scan's fix candidates (title/meta, schema, refresh) + GSC evidence, client facts, services, skip reasons"],
                ["seo_fix_submit", "W", "Submit drafts per candidate. The app validates and queues them in Tools → SEO Fixes"],
              ]},
              { category: "Blog & Social (automation)", tools: [
                ["blog_run_context", "R", "Run mode (RESEARCH / WRITE), client site, location, approved topic + research, site pages, recent posts, photos"],
                ["blog_research_submit", "W", "Submit 10-15 candidate keywords. The app scores SERP weakness (Tier 1/2/Skip + angle) for team approval"],
                ["blog_submit", "W", "Submit the blog post written from an approved keyword. The app validates, stores, publishes or queues"],
                ["blog_photo_preview", "R", "Look at one of the client's blog photos (optimized or the client's own folder) before using it"],
                ["blog_rules_get", "R", "The team's house rules for the blog writer + recent version history"],
                ["blog_rules_update", "W", "Replace the house rules with a new full version (saved as a restorable version)"],
              ]},
              { category: "Vault (client credentials) — write-only, never returns a password", tools: [
                ["vault_list_client_logins", "R", "List a project's client logins — label, url, username, passwordSet (never a password)"],
                ["vault_put_client_login", "W", "Store/update one client login; password goes to Vaultwarden, never readable back"],
              ]},
            ].map((group) => (
              <div key={group.category}>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">{group.category}</p>
                <div className="rounded-md border divide-y divide-border/60">
                  {group.tools.map(([name, rw, desc]) => (
                    <div key={name} className="flex items-start gap-2.5 px-3 py-2">
                      <code className="shrink-0 bg-muted rounded px-1.5 py-0.5 text-xs">{name}</code>
                      <span
                        className={
                          "shrink-0 text-[10px] font-semibold rounded px-1 py-0.5 ring-1 ring-inset " +
                          (rw === "W"
                            ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 ring-amber-500/25"
                            : "bg-muted text-muted-foreground ring-border/50")
                        }
                      >
                        {rw}
                      </span>
                      <span className="text-xs text-muted-foreground pt-0.5">{desc}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      </div>
      )}

      {tab === "api" && (
      <div className="space-y-8">
      {/* Error Codes */}
      <div className="rounded-lg border p-5 space-y-3">
        <h3 className="text-lg font-semibold">Error Codes</h3>
        <div className="rounded-md border overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted/40 border-b">
                <th className="px-3 py-2 text-left font-medium text-muted-foreground">
                  Status
                </th>
                <th className="px-3 py-2 text-left font-medium text-muted-foreground">
                  Meaning
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b">
                <td className="px-3 py-2">
                  <code className="text-xs bg-muted rounded px-1.5 py-0.5">400</code>
                </td>
                <td className="px-3 py-2 text-muted-foreground">
                  Bad Request — missing or invalid parameters
                </td>
              </tr>
              <tr className="border-b">
                <td className="px-3 py-2">
                  <code className="text-xs bg-muted rounded px-1.5 py-0.5">401</code>
                </td>
                <td className="px-3 py-2 text-muted-foreground">
                  Unauthorized — invalid or missing API key
                </td>
              </tr>
              <tr className="border-b">
                <td className="px-3 py-2">
                  <code className="text-xs bg-muted rounded px-1.5 py-0.5">404</code>
                </td>
                <td className="px-3 py-2 text-muted-foreground">
                  Not Found — referenced resource (project, subproject, or template) doesn&apos;t exist
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2">
                  <code className="text-xs bg-muted rounded px-1.5 py-0.5">500</code>
                </td>
                <td className="px-3 py-2 text-muted-foreground">
                  Server Error — unexpected failure
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      </div>
      )}
    </div>
  );
}
