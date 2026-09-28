import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getProjectAccess } from "@/lib/project-api";
import { redactCredential } from "@/lib/vault/redact";
import { vaultSingleCredential, VaultSaveError } from "@/lib/vault/rows";
import { VaultBridgeError } from "@/lib/vault/bridge";
import { isVaultConfigured } from "@/lib/vault/config";
import { recordVaultAudit } from "@/lib/vault/audit";

interface RouteContext {
  params: Promise<{ projectId: string; credentialId: string }>;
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

async function resolveCred(credentialId: string, projectId: string) {
  const cred = await prisma.overviewCredential.findUnique({
    where: { id: credentialId },
    include: { overview: { select: { projectId: true } } },
  });
  if (!cred || cred.overview.projectId !== projectId) return null;
  return cred;
}

// ---------------------------------------------------------------------------
// PATCH /api/projects/[projectId]/overview/credentials/[credentialId]
// Body: { section?, label?, url?, username?, password?, notes? }
// ---------------------------------------------------------------------------
export async function PATCH(req: NextRequest, { params }: RouteContext) {
  const { projectId, credentialId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  const cred = await resolveCred(credentialId, projectId);
  if (!cred) return NextResponse.json({ error: "Credential not found" }, { status: 404 });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const allowed = ["section", "label", "url", "username", "password", "notes"];
  const data: Record<string, string | null> = {};
  for (const key of allowed) {
    if (key in body) {
      data[key] = typeof body[key] === "string" ? (body[key] as string) : null;
    }
  }

  const newPassword = typeof data.password === "string" && data.password ? data.password : null;
  if (newPassword && isVaultConfigured()) {
    const ctx = await vaultContext(projectId, access.userId);
    try {
      data.vaultItemId = await vaultSingleCredential({
        projectId,
        clientAccountId: ctx.clientAccountId,
        name: data.label ?? cred.label,
        url: data.url ?? cred.url,
        username: data.username ?? cred.username,
        password: newPassword,
        vaultItemId: cred.vaultItemId,
        actor: { userId: access.userId, role: ctx.role, source: "api" },
      });
      data.password = null;
    } catch (e) {
      const res = vaultError(e);
      if (res) return res;
      throw e;
    }
  } else if (cred.vaultItemId && "password" in data) {
    delete data.password; // an empty password keeps the vaulted one
  }

  const updated = await prisma.overviewCredential.update({
    where: { id: credentialId },
    data,
  });

  return NextResponse.json({ success: true, data: redactCredential(updated) });
}

// ---------------------------------------------------------------------------
// DELETE /api/projects/[projectId]/overview/credentials/[credentialId]
// ---------------------------------------------------------------------------
export async function DELETE(_req: NextRequest, { params }: RouteContext) {
  const { projectId, credentialId } = await params;
  const access = await getProjectAccess(projectId);
  if (access.error) return access.error;

  const cred = await resolveCred(credentialId, projectId);
  if (!cred) return NextResponse.json({ error: "Credential not found" }, { status: 404 });

  if (cred.vaultItemId) {
    const ctx = await vaultContext(projectId, access.userId);
    // The vault item stays in Vaultwarden; only MagnetOS's link is removed.
    await recordVaultAudit({
      action: "UNLINK", vaultItemId: cred.vaultItemId, projectId, rowId: credentialId,
      userId: access.userId, role: ctx.role, source: "api",
    });
  }
  await prisma.overviewCredential.delete({ where: { id: credentialId } });

  return NextResponse.json({ success: true });
}
