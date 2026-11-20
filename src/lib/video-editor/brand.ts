// A client's brand for the video editor (spec §1–2): colours and logo from the data
// the team keeps, first source that has a value wins (per field); when `detect` is on
// and something is still missing, read it from the client's website and save it into
// the project's Client Details so the next run has it. Never the agency's logo, never
// Magnet's colours.
import prisma from "@/lib/prisma";
import { parseFrontPage, upsertClientAccountForProject, type FrontPage } from "@/lib/clients/upsert";
import { parseDesign } from "@/lib/blog/template/brand";
import { brandRoles, parseHexList, type BrandRoles } from "@/lib/video-editor/brand-roles";
import { detectBrandFromSite, type DetectedBrand, type FetchFn } from "@/lib/video-editor/brand-detect";

export type BrandSource = "client-details" | "overview" | "agents-client" | "blog-design" | "detected" | "none";
export type ResolvedBrand = {
  colors: string[];
  logoUrl: string | null;
  roles: BrandRoles;
  businessName: string;
  website: string | null;
  /** The client's own number, for the end card's call to action. */
  phone: string | null;
  source: { colors: BrandSource; logo: BrandSource };
  /** Detection was attempted and found nothing. */
  detectFailed: boolean;
};

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Don't re-read a client's site more than once a week (found or not): runs wait for it. */
const RETRY_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const DETECT_TIMEOUT_MS = 20_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => { clearTimeout(timer); resolve(v); },
      () => { clearTimeout(timer); resolve(null); }
    );
  });
}

export async function resolveClientBrand(clientAccountId: string, opts: { detect?: boolean; fetchFn?: FetchFn } = {}): Promise<ResolvedBrand> {
  const a = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: {
      businessName: true,
      website: true,
      phone: true,
      agentClient: { select: { primaryColor: true, secondaryColor: true, accentColor: true, logoUrl: true } },
      blogConfig: { select: { design: true } },
      project: { select: { id: true, overview: { select: { brandColors: true, sectionData: true } } } },
    },
  });
  const front = parseFrontPage(a?.project?.overview?.sectionData ?? null);
  const agent = a?.agentClient ?? null;
  const design = parseDesign(a?.blogConfig?.design);

  const colorSources: [BrandSource, string[]][] = [
    ["client-details", parseHexList(front.brandColors)],
    ["overview", parseHexList(a?.project?.overview?.brandColors ?? null)],
    ["agents-client", parseHexList([agent?.primaryColor, agent?.secondaryColor, agent?.accentColor].filter(Boolean))],
    ["blog-design", design ? [design.dark, design.accent] : []],
  ];
  const hit = colorSources.find(([, c]) => c.length);
  let colors = hit?.[1] ?? [];
  let colorSrc: BrandSource = hit?.[0] ?? "none";

  let logoUrl = str(front.logo) ?? str(agent?.logoUrl);
  let logoSrc: BrandSource = str(front.logo) ? "client-details" : logoUrl ? "agents-client" : "none";

  const website = str(a?.website);
  let detectFailed = false;
  const lastTry = Date.parse(String(front.brandDetectAttemptedAt ?? ""));
  const triedRecently = Number.isFinite(lastTry) && Date.now() - lastTry < RETRY_AFTER_MS;
  if (opts.detect && website && !triedRecently && (!colors.length || !logoUrl)) {
    const found = await withTimeout(detectBrandFromSite(website, opts.fetchFn, { colors: !colors.length }), DETECT_TIMEOUT_MS);
    if (!found) {
      detectFailed = true;
      if (a?.project?.id) await saveDetectedBrand(a.project.id, { colors: [], logoUrl: null });
    } else {
      const add: DetectedBrand = { colors: [], logoUrl: null };
      if (!colors.length && found.colors.length) {
        colors = found.colors;
        colorSrc = "detected";
        add.colors = found.colors;
      }
      if (!logoUrl && found.logoUrl) {
        logoUrl = found.logoUrl;
        logoSrc = "detected";
        add.logoUrl = found.logoUrl;
      }
      if (a?.project?.id) await saveDetectedBrand(a.project.id, add);
    }
  }

  return {
    colors,
    logoUrl,
    roles: brandRoles(colors),
    businessName: a?.businessName ?? "",
    website,
    phone: str(a?.phone),
    source: { colors: colorSrc, logo: logoSrc },
    detectFailed,
  };
}

/**
 * Write detected values into the project's Client Details, only where the team left
 * them empty (Brand Colors with words but no hex keeps its text, hexes appended), and
 * stamp `brandDetectedAt`. System actor: runs can start with no session. Keeps the
 * ClientAccount hub in sync like the Client Details tab does.
 */
export async function saveDetectedBrand(projectId: string, found: DetectedBrand): Promise<boolean> {
  const row = await prisma.projectOverview.findUnique({ where: { projectId }, select: { sectionData: true } });
  if (!row) return false;
  let all: Record<string, unknown> = {};
  try {
    all = row.sectionData ? (JSON.parse(row.sectionData) as Record<string, unknown>) : {};
  } catch {
    return false;
  }
  const front: FrontPage = { ...((all.frontPage as FrontPage) ?? {}) };
  let changed = false;

  if (found.logoUrl && !str(front.logo)) {
    front.logo = found.logoUrl;
    changed = true;
  }
  if (found.colors.length) {
    const current = str(front.brandColors);
    const list = found.colors.join(", ");
    if (!current) {
      front.brandColors = list;
      changed = true;
    } else if (!parseHexList(current).length) {
      front.brandColors = `${current} (detected: ${list})`;
      changed = true;
    }
  }
  const now = new Date().toISOString();
  front.brandDetectAttemptedAt = now;
  if (changed) front.brandDetectedAt = now;
  await prisma.projectOverview.update({ where: { projectId }, data: { sectionData: JSON.stringify({ ...all, frontPage: front }) } });
  if (!changed) return false;
  try {
    await upsertClientAccountForProject(projectId);
  } catch (e) {
    console.error("[video-brand] ClientAccount sync after brand detection failed:", (e as Error).message);
  }
  return true;
}
