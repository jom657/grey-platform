import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getProjectAccess, ensureOverview } from "@/lib/project-api";
import { redactCredential } from "@/lib/vault/redact";
import { vaultSingleCredential, VaultSaveError } from "@/lib/vault/rows";
import { VaultBridgeError } from "@/lib/vault/bridge";
import { isVaultConfigured } from "@/lib/vault/config";
import { recordVaultAudit } from "@/lib/vault/audit";

interface RouteContext {
  params: Promise<{ projectId: string }>;
}

// Resolve what the vault needs: the project's client + the caller's role.
async function vaultContext(projectId: string, userId: string) {
  const [project, user] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, select: { clientAccountId: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
  ]);
  return { clientAccountId: project?.clientAccountId ?? null, role: user?.role ?? "MEMBER" };
}

const vaultError = (e: unknown) =>
  e instanceof VaultSaveError || e instanceof VaultBridgeError
    ? NextResponse.json({ error: e.message }, { status: 400 })
    : null;

// ---------------------------------------------------------------------------
// GET /api/projects/[projectId]/overview/credentials
// ---------------------------------------------------------------------------
export async function GET(_req: NextRequest, { params }: RouteContext) {
  const { projectId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  const overview = await ensureOverview(projectId);
  const credentials = await prisma.overviewCredential.findMany({
    where: { overviewId: overview.id },
    orderBy: [{ section: "asc" }, { position: "asc" }],
  });

  return NextResponse.json({ success: true, data: credentials.map(redactCredential) });
}

// ---------------------------------------------------------------------------
// POST /api/projects/[projectId]/overview/credentials
// Body: { section, label, url?, username?, password?, notes? }
// ---------------------------------------------------------------------------
export async function POST(req: NextRequest, { params }: RouteContext) {
  const { projectId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const section = typeof body.section === "string" ? body.section.trim() : "";
  const label   = typeof body.label   === "string" ? body.label.trim()   : "";
  if (!section) return NextResponse.json({ error: "section is required" }, { status: 400 });
  if (!label)   return NextResponse.json({ error: "label is required" },   { status: 400 });

  const overview = await ensureOverview(projectId);

  const max = await prisma.overviewCredential.aggregate({
    where: { overviewId: overview.id },
    _max: { position: true },
  });

  const url = typeof body.url === "string" ? body.url : null;
  const username = typeof body.username === "string" ? body.username : null;
  let password = typeof body.password === "string" && body.password ? body.password : null;
  let vaultItemId: string | null = null;

  // Passwords go to the client's Vaultwarden collection, never this table.
  if (password && isVaultConfigured()) {
    const ctx = await vaultContext(projectId, access.userId);
    try {
      vaultItemId = await vaultSingleCredential({
        projectId, clientAccountId: ctx.clientAccountId, name: label, url, username, password,
        actor: { userId: access.userId, role: ctx.role, source: "api" },
      });
      password = null;
    } catch (e) {
      const res = vaultError(e);
      if (res) return res;
      throw e;
    }
  }

  const credential = await prisma.overviewCredential.create({
    data: {
      overviewId: overview.id,
      section,
      label,
      url,
      username,
      password,
      vaultItemId,
      notes:    typeof body.notes    === "string" ? body.notes    : null,
      position: (max._max.position ?? -1) + 1,
    },
  });

  return NextResponse.json({ success: true, data: redactCredential(credential) }, { status: 201 });
}
