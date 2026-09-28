import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { validateApiKey, unauthorizedResponse } from "@/lib/api-auth";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

type AuditRow = {
  platform: string;
  liveLink: string;
  username: string;
  password: string;
  lastPost: string;
  ghl: boolean;
  headerPhoto: boolean;
  profilePhoto: boolean;
  websiteFooter: boolean;
  correctInfo: boolean;
  gmb: boolean;
  signalGenius: boolean;
  notes: string;
};

const BOOLEAN_KEYS = [
  "ghl", "headerPhoto", "profilePhoto", "websiteFooter",
  "correctInfo", "gmb", "signalGenius",
] as const;

const STRING_KEYS = [
  "platform", "liveLink", "username", "password",
  "lastPost", "notes",
] as const;

function normalizeRow(raw: Record<string, unknown>): AuditRow {
  const row = {} as AuditRow;
  for (const key of STRING_KEYS) {
    row[key] = typeof raw[key] === "string" ? (raw[key] as string) : "";
  }
  for (const key of BOOLEAN_KEYS) {
    row[key] = raw[key] === "true" || raw[key] === true;
  }
  return row;
}

// ---------------------------------------------------------------------------
// GET /api/ext/projects/[projectId]/social-media-audit
// Returns the project's Social Media Audit table — one row per social profile
// with live link, credentials, last-post date, audit checklist booleans, and
// notes. Boolean fields are normalized to true/false (UI stores them as
// "true" / "" strings under the hood).
// ---------------------------------------------------------------------------
export async function GET(request: Request, { params }: RouteContext) {
  if (!(await validateApiKey(request))) return unauthorizedResponse();

  const { projectId } = await params;

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true },
  });
  if (!project) {
    return NextResponse.json(
      { success: false, error: "Project not found" },
      { status: 404 },
    );
  }

  const overview = await prisma.projectOverview.findUnique({
    where: { projectId },
    select: { sectionData: true },
  });

  const sectionData = overview?.sectionData
    ? (JSON.parse(overview.sectionData) as Record<string, unknown>)
    : {};
  const rawRows = Array.isArray(sectionData.socialMediaAudit)
    ? (sectionData.socialMediaAudit as Array<Record<string, unknown>>)
    : [];

  // Passwords are never returned — only whether one is stored (plain or vaulted).
  const rows = rawRows.map((raw) => {
    const r = normalizeRow(raw);
    return { ...r, password: "", passwordSet: r.password.trim() !== "" || typeof raw.vaultItemId === "string" };
  });

  return NextResponse.json({
    success: true,
    data: { projectId, rows },
  });
}
