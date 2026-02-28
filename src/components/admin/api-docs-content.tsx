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

function CodeBlock({ children }: { children: string }) {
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

function ParamTable({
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
  return (
    <div className="max-w-4xl space-y-8">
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
                { step: "1", action: "Create project", endpoint: "POST /api/ext/projects" },
                { step: "2", action: "Create subproject(s) / board(s)", endpoint: "POST /api/ext/projects/{projectId}/subprojects" },
                { step: "3 (optional)", action: "Apply template to a subproject", endpoint: "POST /api/ext/projects/{projectId}/apply-template" },
                { step: "4", action: "Update client details tab", endpoint: "PATCH /api/ext/projects/{projectId}/overview" },
                { step: "5", action: "Link Google Drive folder", endpoint: "PUT /api/ext/projects/{projectId}/drive-folder" },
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
        title="Create Project"
        description="Creates a bare project with members and departments. Subprojects and templates are set up in subsequent steps."
      />

      <Endpoint
        method="POST"
        path="/api/ext/projects"
        description="Create a new project. Returns the projectId needed for all subsequent steps."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              { name: "name", type: "string", required: true, description: "Project name" },
              { name: "ownerId", type: "string", required: true, description: "User ID of the project owner" },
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
    "name": "Acme Corp Website",
    "ownerId": "cm4x7abc123",
    "description": "Full website redesign",
    "departmentIds": ["dept-design-id"],
    "memberIds": ["cm4x7def456"]
  }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (201)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "projectId": "cm5abc123xyz"
  }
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
              { name: "departmentId", type: "string", required: false, description: "Assign a department to this board" },
              { name: "memberIds", type: "string[]", required: false, description: "Board-specific member user IDs" },
              {
                name: "templateId",
                type: "string",
                required: false,
                description: "Apply a template to this board immediately on creation (creates columns + tasks from template)",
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
    "departmentId": "dept-design-id"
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
        description="Update a subproject's name, description, department, or members."
      >
        <Section title="Request Body (JSON — all fields optional)">
          <ParamTable
            params={[
              { name: "name", type: "string", required: false, description: "New board name" },
              { name: "description", type: "string", required: false, description: "New description (pass null to clear)" },
              { name: "departmentId", type: "string", required: false, description: "New department ID (pass null to clear)" },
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

      {/* ── Step 4: Details Tab ── */}
      <GroupHeader
        step={4}
        title="Update Client Details Tab"
        description="Populate the project's Details tab with brand guidelines, credentials/logins, onboarding notes, general notes, and links."
      />

      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/overview"
        description="Get the full details tab — all sections in one call."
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
    "brandColors": "[\"#c0392b\",\"#2980b9\"]",
    "brandFonts": "Inter, Roboto",
    "brandNotes": "Always use the primary red for CTAs.",
    "onboardingNotes": "Send welcome email on day 1.",
    "notes": "General project notes.",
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
        description="Update brand guidelines, onboarding notes, or general notes. All fields are optional."
      >
        <Section title="Request Body (JSON — all fields optional)">
          <ParamTable
            params={[
              { name: "brandColors", type: "string", required: false, description: 'JSON-encoded array of hex colors e.g. \'["#c0392b","#2980b9"]\'' },
              { name: "brandFonts", type: "string", required: false, description: "Font names, comma-separated" },
              { name: "brandNotes", type: "string", required: false, description: "Free-text brand notes" },
              { name: "onboardingNotes", type: "string", required: false, description: "Client onboarding instructions" },
              { name: "notes", type: "string", required: false, description: "General project notes" },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X PATCH https://your-domain.com/api/ext/projects/cm5abc123xyz/overview \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "brandColors": "[\"#c0392b\",\"#2980b9\"]",
    "brandFonts": "Inter, Roboto",
    "onboardingNotes": "Send welcome email on day 1."
  }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{ "success": true, "data": { "id": "ov_abc", "brandColors": "[\"#c0392b\",\"#2980b9\"]", ... } }`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* Credentials */}
      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/overview/credentials"
        description="List all credentials/logins stored in the Details tab."
      >
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": [
    {
      "id": "cred_abc",
      "section": "Website & Hosting",
      "label": "cPanel Login",
      "url": "https://cpanel.example.com",
      "username": "admin",
      "password": "s3cr3t",
      "notes": "Main hosting account",
      "position": 0
    }
  ]
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="POST"
        path="/api/ext/projects/{projectId}/overview/credentials"
        description="Add a credential/login to the Details tab."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              { name: "section", type: "string", required: true, description: 'Group label e.g. "Website & Hosting", "Social Media"' },
              { name: "label", type: "string", required: true, description: 'Display name e.g. "cPanel Login"' },
              { name: "url", type: "string", required: false, description: "Login URL" },
              { name: "username", type: "string", required: false, description: "Username or email" },
              { name: "password", type: "string", required: false, description: "Password" },
              { name: "notes", type: "string", required: false, description: "Additional notes" },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X POST https://your-domain.com/api/ext/projects/cm5abc123xyz/overview/credentials \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "section": "Website & Hosting",
    "label": "cPanel Login",
    "url": "https://cpanel.example.com",
    "username": "admin",
    "password": "s3cr3t"
  }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (201)">
          <CodeBlock>{`{ "success": true, "data": { "id": "cred_abc", "section": "Website & Hosting", ... } }`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="PATCH"
        path="/api/ext/projects/{projectId}/overview/credentials/{credentialId}"
        description="Update an existing credential. All fields are optional."
      >
        <Section title="Request Body (JSON — all fields optional)">
          <ParamTable
            params={[
              { name: "section", type: "string", required: false, description: "Group label" },
              { name: "label", type: "string", required: false, description: "Display name" },
              { name: "url", type: "string", required: false, description: "Login URL" },
              { name: "username", type: "string", required: false, description: "Username" },
              { name: "password", type: "string", required: false, description: "Password" },
              { name: "notes", type: "string", required: false, description: "Notes" },
            ]}
          />
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{ "success": true, "data": { "id": "cred_abc", ... } }`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="DELETE"
        path="/api/ext/projects/{projectId}/overview/credentials/{credentialId}"
        description="Delete a credential."
      >
        <Section title="Success Response (200)">
          <CodeBlock>{`{ "success": true, "data": { "deleted": "cred_abc" } }`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* Onboarding Checklist */}
      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/overview/checklist"
        description="List all onboarding checklist items."
      >
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": [
    { "id": "item_abc", "title": "Send welcome email", "completed": false, "position": 0 }
  ]
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="POST"
        path="/api/ext/projects/{projectId}/overview/checklist"
        description="Add an item to the onboarding checklist."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              { name: "title", type: "string", required: true, description: "Checklist item text" },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X POST https://your-domain.com/api/ext/projects/cm5abc123xyz/overview/checklist \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{ "title": "Send welcome email" }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (201)">
          <CodeBlock>{`{ "success": true, "data": { "id": "item_abc", "title": "Send welcome email", "completed": false } }`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="PATCH"
        path="/api/ext/projects/{projectId}/overview/checklist/{itemId}"
        description="Update a checklist item's title or completion status."
      >
        <Section title="Request Body (JSON — all fields optional)">
          <ParamTable
            params={[
              { name: "title", type: "string", required: false, description: "New item text" },
              { name: "completed", type: "boolean", required: false, description: "true to mark done, false to uncheck" },
            ]}
          />
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{ "success": true, "data": { "id": "item_abc", "completed": true, ... } }`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="DELETE"
        path="/api/ext/projects/{projectId}/overview/checklist/{itemId}"
        description="Delete a checklist item."
      >
        <Section title="Success Response (200)">
          <CodeBlock>{`{ "success": true, "data": { "deleted": "item_abc" } }`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* Links */}
      <Endpoint
        method="GET"
        path="/api/ext/projects/{projectId}/overview/links"
        description="List all links saved in the Details tab."
      >
        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": [
    { "id": "link_abc", "url": "https://figma.com/file/abc", "title": "Figma Designs", "position": 0 }
  ]
}`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="POST"
        path="/api/ext/projects/{projectId}/overview/links"
        description="Add a link to the Details tab."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              { name: "url", type: "string", required: true, description: "Full URL" },
              { name: "title", type: "string", required: false, description: "Optional display title" },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X POST https://your-domain.com/api/ext/projects/cm5abc123xyz/overview/links \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{ "url": "https://figma.com/file/abc", "title": "Figma Designs" }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (201)">
          <CodeBlock>{`{ "success": true, "data": { "id": "link_abc", "url": "https://figma.com/file/abc", "title": "Figma Designs" } }`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="PATCH"
        path="/api/ext/projects/{projectId}/overview/links/{linkId}"
        description="Update a link's URL or title."
      >
        <Section title="Request Body (JSON — all fields optional)">
          <ParamTable
            params={[
              { name: "url", type: "string", required: false, description: "New URL" },
              { name: "title", type: "string", required: false, description: "New title (pass null to clear)" },
            ]}
          />
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{ "success": true, "data": { "id": "link_abc", "url": "...", "title": "..." } }`}</CodeBlock>
        </Section>
      </Endpoint>

      <Endpoint
        method="DELETE"
        path="/api/ext/projects/{projectId}/overview/links/{linkId}"
        description="Delete a link."
      >
        <Section title="Success Response (200)">
          <CodeBlock>{`{ "success": true, "data": { "deleted": "link_abc" } }`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* ── Step 5: Drive Folder ── */}
      <GroupHeader
        step={5}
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
  );
}
