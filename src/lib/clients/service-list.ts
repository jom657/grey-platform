import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  clientBrainSchema,
  migrateAiContextToBrain,
  parseServiceLines,
  renderBrainToMarkdown,
  type ClientBrain,
} from "@/lib/clients/brain";
import { getProjectFormsData } from "@/lib/onboarding/forms";

export { parseServiceLines, SERVICE_LIST_MAX } from "@/lib/clients/brain";

/**
 * "Services we perform": the jobs a client does (Water Heater Replacement),
 * kept as a list in the Client Brain. Filled ONCE: from the onboarding form when
 * it has clean answers, otherwise when someone clicks Find with AI (Claude on the
 * sidecar reads the website) or types them in. Runs read it and never look it up again.
 */

export type ServiceListSource = NonNullable<ClientBrain["serviceListSource"]>;

// Onboarding questions whose answers name the client's services.
const ONBOARDING_KEYS = ["localMoneyServices", "webServices", "lsaServices", "ppcPromote", "adsPromote"];

function parseBrain(row: { brain: unknown; aiContext: string | null }): ClientBrain {
  if (row.brain) {
    const parsed = clientBrainSchema.safeParse(row.brain);
    if (parsed.success) return parsed.data;
  }
  return migrateAiContextToBrain(row.aiContext);
}

/** The saved list (empty when not filled yet). */
export function readServiceList(row: { brain: unknown; aiContext: string | null }): string[] {
  return (parseBrain(row).serviceList ?? []).map((s) => s.trim()).filter(Boolean);
}

/** Write the list into the Brain (+ the aiContext mirror the sidecar reads). */
export async function saveServiceList(clientAccountId: string, services: string[], source: ServiceListSource) {
  const row = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { brain: true, aiContext: true } });
  if (!row) throw new Error("Client not found");
  const list = parseServiceLines(services.join("\n"));
  const next: ClientBrain = {
    ...parseBrain(row),
    serviceList: list,
    serviceListSource: source,
    updatedAt: new Date().toISOString(),
  };
  await prisma.clientAccount.update({
    where: { id: clientAccountId },
    data: { brain: next as unknown as Prisma.InputJsonValue, aiContext: renderBrainToMarkdown(next) },
  });
  return list;
}

/** Raw onboarding answers to the service questions, joined. */
async function onboardingServiceText(projectId: string | null | undefined): Promise<string> {
  if (!projectId) return "";
  const forms = await getProjectFormsData(projectId).catch(() => null);
  const parts: string[] = [];
  for (const g of forms?.groups ?? [])
    for (const st of g.steps)
      for (const f of st.fields)
        if (ONBOARDING_KEYS.includes(f.key) && f.value != null) {
          parts.push(Array.isArray(f.value) ? f.value.join("\n") : String(f.value));
        }
  return parts.join("\n").trim();
}

/** Clean service names from the onboarding form, or [] (no AI). */
export async function servicesFromOnboarding(projectId: string | null | undefined): Promise<string[]> {
  return parseServiceLines(await onboardingServiceText(projectId));
}

const withScheme = (url: string | null) => {
  const u = url?.trim();
  return u ? (/^https?:\/\//i.test(u) ? u : `https://${u}`) : null;
};

const sidecarConfigured = () => !!(process.env.CLAUDE_SIDECAR_URL && process.env.CLAUDE_SIDECAR_TOKEN);

/** `{"source": "website" | "ai", "services": [...]}` from the sidecar's reply, or null. */
export function parseSidecarServices(out: string): { source: "website" | "ai"; services: string[] } | null {
  const text = out.replace(/```[a-z]*/gi, "");
  try {
    const obj = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { source?: unknown; services?: unknown };
    const list = Array.isArray(obj.services) ? obj.services.filter((x): x is string => typeof x === "string") : [];
    const services = parseServiceLines(list.join("\n"));
    return services.length ? { source: obj.source === "website" ? "website" : "ai", services } : null;
  } catch {
    return null;
  }
}

/** The one-off `claude -p` prompt: read the website, else list typical services. */
export function buildServicesPrompt(c: { businessName: string; website: string | null; formText: string; about: string }): string {
  return [
    `Find the services that the local business "${c.businessName}" performs for its customers.`,
    "You are headless: nobody can answer questions. Do not ask anything, do not edit files, do not call our app's MCP tools.",
    "",
    c.website
      ? `1. Read their website ${c.website}: the home page, the services menu and the service pages it links to. List the services they say they offer (source "website").`
      : "1. They have no website on file; skip to step 2.",
    '2. Only if the website gives nothing usable, list the typical services a business like this performs, based on the details below (source "ai").',
    "",
    "Rules for each service:",
    '- One job the business does for customers, 2 to 6 words, Title Case, e.g. "Stamped Concrete Patios", "Water Heater Replacement".',
    '- Specific work, not marketing words (no "Quality Service", "Free Estimates", "24/7"), no city names, no brand names.',
    "- Never list marketing or SEO agency services (SEO, Omni Channel SEO, GMB packages, Google Ads, Web Design) unless that is their own trade.",
    "- 8 to 15 items, no duplicates.",
    "",
    'Reply with ONLY this JSON, nothing else: {"source": "website" or "ai", "services": ["...", "..."]}',
    ...(c.formText ? [`\nOnboarding answers:\n${c.formText}`] : []),
    ...(c.about ? [`\nWhat we know about the business (AI Context):\n${c.about}`] : []),
  ].join("\n");
}

async function websiteText(url: string | null): Promise<string> {
  const href = withScheme(url);
  if (!href) return "";
  try {
    const { extractUrl } = await import("@/lib/agents/ingestion/extractors/url");
    return (await extractUrl(href)).slice(0, 12000);
  } catch {
    return "";
  }
}

/** Fallback when no sidecar is configured: one System Default LLM call → string array or []. */
async function askForServices(system: string, user: string): Promise<string[]> {
  const { getSystemDefaultLLM } = await import("@/lib/agents/system-defaults");
  const { getProvider } = await import("@/lib/agents/providers");
  const { provider, model } = await getSystemDefaultLLM();
  const llm = await getProvider(provider);
  const res = await llm.chat({
    model,
    system,
    messages: [{ role: "user", content: user }],
    maxTokens: 8000,
    temperature: 0.2,
    enablePromptCaching: false,
  });
  const text = (res.content ?? "").replace(/```[a-z]*/gi, "");
  const json = text.slice(text.indexOf("["), text.lastIndexOf("]") + 1);
  try {
    const arr = JSON.parse(json);
    return Array.isArray(arr) ? parseServiceLines(arr.filter((x) => typeof x === "string").join("\n")) : [];
  } catch {
    return [];
  }
}

const RULES = [
  "Return ONLY a JSON array of strings, nothing else.",
  "Each string is one service the business performs for customers, 2 to 6 words, Title Case, e.g. \"Water Heater Replacement\", \"Drain Cleaning\".",
  "Specific jobs, not marketing words (no \"Quality Service\", \"Free Estimates\", \"24/7\"), no city names, no brand names.",
  "Never include marketing or SEO agency services (SEO, Omni Channel SEO, Google Ads, Web Design) unless that IS the business's own trade.",
  "8 to 15 items. No duplicates.",
].join("\n");

/**
 * Find with AI (team-triggered, once): the onboarding form first (free); then one
 * `claude -p` on the sidecar that reads the website itself and falls back to
 * typical services for the business (Max subscription, team-facing only). The
 * System Default LLM is used only when no sidecar is configured. Saves the result.
 */
export async function findServicesWithAi(clientAccountId: string): Promise<{ services: string[]; source: ServiceListSource }> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { businessName: true, website: true, brain: true, aiContext: true, project: { select: { id: true } } },
  });
  if (!client) throw new Error("Client not found");

  const fromForm = await servicesFromOnboarding(client.project?.id);
  if (fromForm.length) return { services: await saveServiceList(clientAccountId, fromForm, "onboarding"), source: "onboarding" };

  const formText = await onboardingServiceText(client.project?.id);
  const brain = parseBrain(client);
  const about = [brain.core.businessSnapshot, brain.core.services, brain.legacy].filter(Boolean).join("\n\n").slice(0, 6000);

  if (sidecarConfigured()) {
    const { runSidecarPrompt } = await import("@/lib/agents/skills/sidecar");
    const { randomUUID } = await import("node:crypto");
    const out = await runSidecarPrompt({
      runId: `client-services-${randomUUID()}`,
      skillName: "client-services",
      prompt: buildServicesPrompt({ businessName: client.businessName, website: withScheme(client.website), formText, about }),
    });
    const found = parseSidecarServices(out);
    if (!found) throw new Error("Claude couldn't find services for this client. Enter them manually.");
    return { services: await saveServiceList(clientAccountId, found.services, found.source), source: found.source };
  }

  const site = await websiteText(client.website);
  if (site || formText) {
    const found = await askForServices(
      `You extract the services a local business offers from its own website and onboarding answers.\nOnly list services the text actually mentions.\n${RULES}`,
      [`Business: ${client.businessName}`, formText && `Onboarding answers:\n${formText}`, site && `Website text:\n${site}`]
        .filter(Boolean)
        .join("\n\n")
    );
    if (found.length) return { services: await saveServiceList(clientAccountId, found, "website"), source: "website" };
  }
  const guessed = await askForServices(
    `You list the typical services a local business of this kind performs.\n${RULES}`,
    [`Business: ${client.businessName}`, client.website && `Website: ${client.website}`, about && `What we know:\n${about}`]
      .filter(Boolean)
      .join("\n\n")
  );
  if (!guessed.length) throw new Error("AI couldn't find services for this client. Enter them manually.");
  return { services: await saveServiceList(clientAccountId, guessed, "ai"), source: "ai" };
}
