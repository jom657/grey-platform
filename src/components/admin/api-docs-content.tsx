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
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  description: string;
  children: React.ReactNode;
}) {
  const methodColors: Record<string, string> = {
    GET: "bg-emerald-500/10 text-emerald-600 border-emerald-500/20",
    POST: "bg-blue-500/10 text-blue-600 border-blue-500/20",
    PUT: "bg-amber-500/10 text-amber-600 border-amber-500/20",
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

      {/* Endpoint 1: Create Project */}
      <Endpoint
        method="POST"
        path="/api/ext/projects"
        description="Create a new project with optional members, departments, and template."
      >
        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              {
                name: "name",
                type: "string",
                required: true,
                description: "Project name",
              },
              {
                name: "ownerId",
                type: "string",
                required: true,
                description: "User ID of the project owner",
              },
              {
                name: "description",
                type: "string",
                required: false,
                description: "Project description",
              },
              {
                name: "memberIds",
                type: "string[]",
                required: false,
                description: "Array of user IDs to add as members",
              },
              {
                name: "departmentIds",
                type: "string[]",
                required: false,
                description:
                  "Array of department IDs (all active users in those departments will be added)",
              },
              {
                name: "templateId",
                type: "string",
                required: false,
                description:
                  "Template ID to apply on creation (clones columns, tasks, subtasks, and assignments)",
              },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X POST https://your-domain.com/api/ext/projects \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "New Website Redesign",
    "ownerId": "cm4x7abc123",
    "description": "Q2 website overhaul",
    "departmentIds": ["dept-design-id"],
    "templateId": "template-web-id"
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

      {/* Endpoint 2: Search Projects */}
      <Endpoint
        method="GET"
        path="/api/ext/projects?q={query}&limit={limit}"
        description="Search projects by name with partial, case-insensitive matching."
      >
        <Section title="Query Parameters">
          <ParamTable
            params={[
              {
                name: "q",
                type: "string",
                required: true,
                description: "Search term (partial match on project name)",
              },
              {
                name: "limit",
                type: "number",
                required: false,
                description: "Max results to return (1-100, default 20)",
              },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl "https://your-domain.com/api/ext/projects?q=website&limit=5" \\
  -H "Authorization: Bearer mm_your_api_key_here"`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": [
    {
      "id": "cm5abc123xyz",
      "name": "New Website Redesign",
      "description": "Q2 website overhaul",
      "status": "ONBOARDING",
      "ownerId": "cm4x7abc123",
      "ownerName": "John Doe",
      "createdAt": "2025-06-15T10:30:00.000Z"
    }
  ]
}`}</CodeBlock>
        </Section>
      </Endpoint>

      {/* Endpoint 3: Apply Template */}
      <Endpoint
        method="POST"
        path="/api/ext/projects/{projectId}/apply-template"
        description="Apply a template to an existing project. Clones columns, tasks, subtasks, and assignments from the template into the project."
      >
        <Section title="URL Parameters">
          <ParamTable
            params={[
              {
                name: "projectId",
                type: "string",
                required: true,
                description: "The ID of the target project",
              },
            ]}
          />
        </Section>

        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              {
                name: "templateId",
                type: "string",
                required: true,
                description: "The ID of the template to apply",
              },
            ]}
          />
        </Section>

        <Section title="Example Request">
          <CodeBlock>{`curl -X POST https://your-domain.com/api/ext/projects/cm5abc123xyz/apply-template \\
  -H "Authorization: Bearer mm_your_api_key_here" \\
  -H "Content-Type: application/json" \\
  -d '{
    "templateId": "template-web-id"
  }'`}</CodeBlock>
        </Section>

        <Section title="Success Response (200)">
          <CodeBlock>{`{
  "success": true,
  "data": {
    "projectId": "cm5abc123xyz",
    "tasksCreated": 8
  }
}`}</CodeBlock>
        </Section>

        <Section title="Behavior Notes">
          <ul className="list-disc list-inside text-sm text-muted-foreground space-y-1">
            <li>
              Columns are matched by name (case-insensitive). Unmatched template
              columns are created as new columns.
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
              If a template task has <code className="bg-muted rounded px-1 py-0.5 text-xs">dueDays</code> set,
              the due date is calculated from the current date.
            </li>
          </ul>
        </Section>
      </Endpoint>

      {/* Endpoint 4: Set Drive Folder */}
      <Endpoint
        method="PUT"
        path="/api/ext/projects/{projectId}/drive-folder"
        description="Set or update the Google Drive folder for a project. Attachments uploaded to tasks in this project will be stored in the specified Drive folder."
      >
        <Section title="URL Parameters">
          <ParamTable
            params={[
              {
                name: "projectId",
                type: "string",
                required: true,
                description: "The ID of the target project",
              },
            ]}
          />
        </Section>

        <Section title="Request Body (JSON)">
          <ParamTable
            params={[
              {
                name: "folderUrl",
                type: "string",
                required: true,
                description:
                  "Google Drive folder URL or raw folder ID (e.g. https://drive.google.com/drive/folders/1ABC...)",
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
            <li>Once set, any file attachments uploaded to tasks in this project will go to the Drive folder.</li>
          </ul>
        </Section>
      </Endpoint>

      {/* Endpoint 5: Get Drive Folder */}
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

      {/* Endpoint 6: Remove Drive Folder */}
      <Endpoint
        method="DELETE"
        path="/api/ext/projects/{projectId}/drive-folder"
        description="Remove the Google Drive folder configuration from a project. Future attachments will be stored locally."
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
                  <code className="text-xs bg-muted rounded px-1.5 py-0.5">
                    400
                  </code>
                </td>
                <td className="px-3 py-2 text-muted-foreground">
                  Bad Request — missing or invalid parameters
                </td>
              </tr>
              <tr className="border-b">
                <td className="px-3 py-2">
                  <code className="text-xs bg-muted rounded px-1.5 py-0.5">
                    401
                  </code>
                </td>
                <td className="px-3 py-2 text-muted-foreground">
                  Unauthorized — invalid or missing API key
                </td>
              </tr>
              <tr className="border-b">
                <td className="px-3 py-2">
                  <code className="text-xs bg-muted rounded px-1.5 py-0.5">
                    404
                  </code>
                </td>
                <td className="px-3 py-2 text-muted-foreground">
                  Not Found — referenced resource (owner, project, or template) doesn&apos;t exist
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2">
                  <code className="text-xs bg-muted rounded px-1.5 py-0.5">
                    500
                  </code>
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
