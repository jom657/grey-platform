// _CLIENT.md: the one file the website agent reads before every step. It holds
// this client's facts, says what is unknown, and never holds a login.
import { readAgencyPlaybook } from "@/lib/agencies/playbook";
import { renderPlaybook, type AgencyPlaybook } from "@/lib/agencies/playbook-render";
import type { ClientFacts } from "@/lib/agency-agents/brain-profile";
import { BRAIN_LISTS, BRAIN_SECTIONS, clientBrainSchema, renderBrainSections, type ClientBrain } from "@/lib/clients/brain";
import prisma from "@/lib/prisma";

/** What may be written, in order. An allow list, so credentials, legacy and the rest never get in.
 * `services` and `serviceAreas` have headings of their own. */
const BRAIN_KEYS = [
  "businessSnapshot",
  "voiceTone",
  "audience",
  "dosDonts",
  "differentiators",
  "offers",
  "conversionGoals",
  "brandLook",
  "writingSamples",
  "keyLinks",
  "targetKeywords",
  "priorityPages",
  "competitorList",
];

/** Only a-z, 0-9 and single dashes, never at the ends. */
const slugPart = (text: string, max?: number) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-/, "")
    .slice(0, max)
    .replace(/-$/, "");

/** The folder name: safe for a disk (always ^[a-z0-9-]+$), and the id's tail keeps two clients of one name apart. */
export function websiteSlug(client: { id: string; businessName: string }, tail = client.id.slice(-6)): string {
  return [slugPart(client.businessName, 30) || "site", slugPart(tail)].filter(Boolean).join("-");
}

/** The folder of a client's next build: always their first build's, also after a rename, and never another client's. */
export async function clientSlug(client: { id: string; businessName: string }): Promise<string> {
  const first = await prisma.websiteBuild.findFirst({
    where: { clientAccountId: client.id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { slug: true },
  });
  if (first) return first.slug;
  // Not locked. Two first builds of one client at once get the same slug, unless the client is renamed
  // in between. Two clients could share one only when their names (cut at 30) and the last 6 characters
  // of their ids are the same and both start their first build in the same moment.
  const slug = websiteSlug(client);
  const taken = await prisma.websiteBuild.findFirst({ where: { slug, clientAccountId: { not: client.id } }, select: { id: true } });
  return taken ? websiteSlug(client, client.id) : slug;
}

/** A stored value on one line, so it can't add a heading of its own. */
const oneLine = (v: string | null | undefined) => (v ?? "").replace(/\s*[\r\n\u2028\u2029]+\s*/g, " ").trim();

const bullets = (items: string[]) => items.map((i) => `- ${i}`).join("\n");

function eachOnce(items: string[]): string[] {
  const seen = new Map<string, string>();
  for (const item of items.map(oneLine).filter(Boolean)) {
    const key = item.toLowerCase();
    if (!seen.has(key)) seen.set(key, item);
  }
  return [...seen.values()];
}

const labelOf = (key: string) => [...BRAIN_SECTIONS, ...BRAIN_LISTS].find((s) => s.key === key)!.label;

export function buildClientFile(input: {
  slug: string;
  client: ClientFacts;
  brain: unknown;
  playbook: AgencyPlaybook | null;
}): string {
  const { client } = input;
  const parsed = clientBrainSchema.safeParse(input.brain);
  // Custom sections are dropped here: the renderer matches them by label, so one named "keyLinks" would ride in.
  const brain: ClientBrain = parsed.success
    ? { ...(parsed.data as ClientBrain), custom: undefined }
    : { version: 2, core: {}, extended: {} };
  const missing: string[] = [];

  const name = oneLine(client.businessName);
  const basics = [`Business name: ${name}`, `Slug: ${input.slug}`];
  for (const [label, value] of [
    ["Phone", oneLine(client.phone)],
    ["Website", oneLine(client.website)],
    ["Address", oneLine(client.address)],
  ]) {
    if (value) basics.push(`${label}: ${value}`);
    else missing.push(label);
  }
  const parts = [`# ${name}`, `## Basics\n${bullets(basics)}`];

  const services = [bullets((brain.serviceList ?? []).map(oneLine).filter(Boolean)), (brain.core.services ?? "").trim()]
    .filter(Boolean)
    .join("\n\n");
  if (services) parts.push(`## Services They Provide\n${services}`);
  else missing.push("Services");

  const areas = eachOnce([client.serviceArea ?? "", ...(brain.serviceAreas ?? [])]);
  if (areas.length) parts.push(`## Service Area\n${bullets(areas)}`);
  else missing.push("Service area");

  // One key at a time: the renderer has its own order.
  for (const key of BRAIN_KEYS) {
    const section = renderBrainSections(brain, [key]);
    if (section) parts.push(section);
    else missing.push(labelOf(key));
  }

  const playbook = renderPlaybook(input.playbook);
  if (playbook) parts.push(`## Agency playbook\n\n${playbook}`);

  if (missing.length) {
    parts.push(`## Not known\nAsk about these. Do not make them up.\n${bullets(missing)}`);
  }
  return `${parts.join("\n\n")}\n`;
}

/** Team code, so the normal client; the agency is part of the lookup so a wrong pair finds nothing. */
export async function loadClientFile(build: { agencyId: string; clientAccountId: string; slug: string }): Promise<string> {
  const client = await prisma.clientAccount.findFirst({
    where: { id: build.clientAccountId, agencyId: build.agencyId },
    select: { businessName: true, website: true, phone: true, address: true, serviceArea: true, brain: true },
  });
  if (!client) throw new Error("Client not found");
  const { brain, ...facts } = client;
  const playbook = await readAgencyPlaybook(build.agencyId);
  return buildClientFile({ slug: build.slug, client: facts, brain, playbook });
}
