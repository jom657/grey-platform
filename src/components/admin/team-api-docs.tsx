"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight, Search } from "lucide-react";
import { CodeBlock, ParamTable } from "@/components/admin/api-docs-content";
import { Input } from "@/components/ui/input";
import type { ToolDoc, ToolGroupDoc } from "@/lib/team-mcp/describe";

interface TeamApiDocsProps {
  groups: ToolGroupDoc[];
  /** The full address of the MCP endpoint on this server. */
  endpoint: string;
  keyPerMinute: number;
  agencyPerMinute: number;
}

const REPLIES: { code: string; meaning: string }[] = [
  { code: "401 Unauthorized", meaning: "The key is missing, wrong or revoked." },
  { code: "429 Too many requests", meaning: "The key used up its calls for this minute. Wait the seconds in Retry-After." },
  { code: "400 Batch requests aren't supported.", meaning: "Send one call per request." },
  { code: "405 Method not allowed", meaning: "Use POST." },
  { code: "500 Internal error", meaning: "Something broke on the platform. Try again." },
];

function matches(tool: ToolDoc, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${tool.name} ${tool.name.replaceAll("_", " ")} ${tool.description} ${tool.params.map((p) => p.name).join(" ")}`.toLowerCase();
  return words.every((w) => text.includes(w));
}

function Tool({ tool }: { tool: ToolDoc }) {
  return (
    <details className="group rounded-lg border">
      <summary className="flex cursor-pointer list-none items-start gap-2 rounded-lg px-4 py-3 outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
        <span className="min-w-0">
          <code className="break-all text-sm font-semibold">{tool.name}</code>
          <span className="mt-1 block text-sm text-muted-foreground group-open:hidden">
            <span className="line-clamp-1">{tool.description}</span>
          </span>
        </span>
      </summary>
      <div className="space-y-4 border-t px-4 py-4">
        <p className="text-sm text-muted-foreground">{tool.description}</p>
        {tool.params.length > 0 ? (
          <div className="overflow-x-auto">
            <ParamTable params={tool.params} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Takes no arguments.</p>
        )}
      </div>
    </details>
  );
}

/** Docs of the team agent tools. Everything about a tool comes in through `groups`, built from the live tools. */
export function TeamApiDocs({ groups, endpoint, keyPerMinute, agencyPerMinute }: TeamApiDocsProps) {
  const [query, setQuery] = useState("");
  const shown = groups.map((g) => ({ ...g, tools: g.tools.filter((t) => matches(t, query)) })).filter((g) => g.tools.length > 0);
  const total = groups.reduce((n, g) => n + g.tools.length, 0);

  return (
    <div className="max-w-4xl space-y-8">
      <section className="space-y-4 rounded-lg border p-5">
        <h2 className="text-lg font-semibold">Connect</h2>
        <p className="text-sm text-muted-foreground">
          One address and one key for all agencies. It is for our own team only: never give a key to an agency or a client.
        </p>
        <CodeBlock>{endpoint}</CodeBlock>
        <ol className="list-decimal space-y-3 pl-5 text-sm">
          <li>
            On{" "}
            <Link href="/admin/agencies" className="text-primary underline underline-offset-2">
              Agencies
            </Link>
            , open <strong>Team agent keys</strong> and make a key. It is shown once. Tasks and comments made with it carry the name of the admin who made it.
          </li>
          <li>
            <strong>Claude app:</strong> add a custom connector with the address above, choose <strong>API key</strong>, and send it as{" "}
            <strong>Authorization: Bearer</strong>. Everyone who uses that connector gets the key&apos;s access.
          </li>
          <li>
            <strong>Claude Code:</strong> run this with your own key:
            <div className="mt-2">
              <CodeBlock>{`claude mcp add --transport http team-agents ${endpoint} --header "Authorization: Bearer <key>"`}</CodeBlock>
            </div>
          </li>
          <li>
            Add the <code className="rounded bg-muted px-1.5 py-0.5 text-xs">reporting</code> skill, then start a message with <strong>/reporting</strong> (or <strong>reporting:</strong> in Discord). Claude then uses only these
            tools, asks before it creates anything, and answers in short messages. The file is <code className="break-all rounded bg-muted px-1.5 py-0.5 text-xs">docs/agent-skills/reporting/SKILL.md</code> in
            the code.
          </li>
        </ol>
      </section>

      <section className="space-y-4 rounded-lg border p-5">
        <h2 className="text-lg font-semibold">Limits and answers</h2>
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
          <li>{agencyPerMinute} calls a minute for each agency, counted across all keys.</li>
          <li>{keyPerMinute} calls a minute for each key.</li>
          <li>The key goes in the Authorization header, never in the web address.</li>
          <li>A tool that refuses answers in plain words and changes nothing.</li>
          <li>No tool emails, messages, publishes or deletes.</li>
        </ul>
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40">
                <th className="px-3 py-2 text-left font-medium text-muted-foreground">Answer</th>
                <th className="px-3 py-2 text-left font-medium text-muted-foreground">What it means</th>
              </tr>
            </thead>
            <tbody>
              {REPLIES.map((r) => (
                <tr key={r.code} className="border-b last:border-0">
                  <td className="px-3 py-2">
                    <code className="text-xs">{r.code}</code>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{r.meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">
              Tools <span className="font-normal tabular-nums text-muted-foreground">({total})</span>
            </h2>
            <p className="text-sm text-muted-foreground">This list comes from the tools themselves, so it is always up to date.</p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tools" aria-label="Search tools" className="pl-8" />
          </div>
        </div>
        {shown.length === 0 && <p className="text-sm text-muted-foreground">No tool matches that search.</p>}
        {shown.map((g) => (
          <div key={g.key} className="space-y-3">
            <div>
              <h3 className="text-base font-semibold">{g.title}</h3>
              <p className="text-sm text-muted-foreground">{g.description}</p>
            </div>
            {g.tools.map((t) => (
              <Tool key={t.name} tool={t} />
            ))}
          </div>
        ))}
      </section>
    </div>
  );
}
