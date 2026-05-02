import prisma from '@/lib/prisma'
import type { Prisma } from '@prisma/client'
import type { SkillVariable } from '@/actions/agents/skills'

// Built-in seed skills shipped with the platform. Each has a stable `name`
// so we can upsert idempotently — the Skills page calls
// `seedSampleSkillsIfMissing()` on render and quietly creates any that are
// absent. Admins can edit prompts / disable / delete freely afterwards.

interface SampleSkill {
  name: string
  displayName: string
  description: string
  promptTemplate: string
  inputSchema: SkillVariable[]
  sampleInput: Record<string, unknown>
}

const SAMPLES: SampleSkill[] = [
  {
    name: 'local_page_seo_audit',
    displayName: 'Local Page SEO Audit',
    description:
      "Paste a client's web page URL and get a structured SEO audit: title/meta quality, H1, content depth, keyword usage, CTAs, and 5 prioritized improvements. Great for new-client onboarding and quarterly reviews.",
    inputSchema: [
      {
        name: 'page_url',
        type: 'url',
        required: true,
        description: 'Full URL of the page to audit (e.g., https://client.com/garage-door-repair)',
      },
      {
        name: 'target_keywords',
        type: 'string',
        required: false,
        description: 'Comma-separated target keywords this page should rank for',
      },
      {
        name: 'business_type',
        type: 'string',
        required: false,
        description: 'Short description of the client business (e.g., "garage door repair in Burlingame, CA")',
      },
    ],
    promptTemplate: `You are a senior SEO auditor for a local-services marketing agency. Audit the following web page and produce a concise, actionable report.

Business type: {{business_type}}
Target keywords: {{target_keywords}}

Page content (extracted from URL):
---
{{page_url}}
---

Produce the audit in this exact format:

## Quick verdict
One sentence — is this page in good shape, needs work, or is broken?

## What's working
- 3 bullets max — concrete things this page does well

## What's broken or weak
- 3-5 bullets — specific issues (missing/weak title, no H1, thin content, no CTAs, missing schema, etc.)

## Top 5 prioritized fixes
1. [highest impact first] - what to change + why it matters
2. ...

## Suggested rewrites
- **Title tag:** suggested replacement (under 60 chars)
- **Meta description:** suggested replacement (under 155 chars)
- **H1:** suggested replacement

Be specific. Reference actual content from the page. Skip generic SEO platitudes. No preamble.`,
    sampleInput: {
      page_url: 'https://example.com',
      target_keywords: 'garage door repair, garage door installation',
      business_type: 'garage door repair company in Burlingame, CA',
    },
  },
  {
    name: 'review_responder',
    displayName: 'Customer Review Responder',
    description:
      'Drafts a personal, on-brand reply to a customer review. Handles 5-star raves, 1-star complaints, and everything in between. Save the agency a daily reputation-management chore.',
    inputSchema: [
      {
        name: 'review_text',
        type: 'string',
        required: true,
        description: 'The full text of the customer review',
      },
      {
        name: 'star_rating',
        type: 'number',
        required: true,
        description: 'Rating 1-5',
      },
      {
        name: 'reviewer_name',
        type: 'string',
        required: false,
        description: 'First name of the reviewer (use "valued customer" if unknown)',
      },
      {
        name: 'business_name',
        type: 'string',
        required: true,
        description: 'Name of the client business responding',
      },
      {
        name: 'service_mentioned',
        type: 'string',
        required: false,
        description: 'Specific product/service the review mentioned, if any',
      },
    ],
    promptTemplate: `You are writing a public reply to a customer review on behalf of {{business_name}}. The reply will appear under the review on Google / Yelp / Facebook.

Review ({{star_rating}}-star) from {{reviewer_name}}:
"{{review_text}}"

Service mentioned: {{service_mentioned}}

Write a reply that:
- Opens with the reviewer's first name when known (otherwise "Hi there,")
- Sounds like a real human at a small local business — warm, specific, never corporate
- For 4-5 stars: thank them genuinely, reference one specific thing they said, end with a low-pressure invitation back
- For 3 stars: thank them for the honest feedback, acknowledge the part they were less happy with, offer to make it right (give a way to reach the team)
- For 1-2 stars: do NOT get defensive. Acknowledge their experience, take responsibility, offer concrete next steps and direct contact. Never argue facts in public.
- Maximum 4 sentences. No emojis. No "we strive to" / "your satisfaction is our priority" type filler.
- End with a sign-off: "— The {{business_name}} team"

Output only the reply text, nothing else.`,
    sampleInput: {
      review_text:
        'Tech showed up on time, fixed the broken spring in under an hour, and the price was exactly what they quoted. Would use them again.',
      star_rating: 5,
      reviewer_name: 'Sarah',
      business_name: 'Prestige Garage Door',
      service_mentioned: 'garage door spring repair',
    },
  },
]

let seeded = false

/**
 * Idempotently create any sample skills that don't exist yet. Cheap to
 * call repeatedly — guarded by an in-process flag and per-row name check.
 * Called from `getSkills()` so the library is never empty on first visit.
 */
export async function seedSampleSkillsIfMissing(): Promise<void> {
  if (seeded) return
  for (const sample of SAMPLES) {
    const existing = await prisma.skill.findUnique({
      where: { name: sample.name },
      select: { id: true },
    })
    if (existing) continue
    await prisma.skill.create({
      data: {
        name: sample.name,
        displayName: sample.displayName,
        description: sample.description,
        skillType: 'PROMPT_ONLY',
        isBuiltIn: true,
        promptTemplate: sample.promptTemplate,
        inputSchema: sample.inputSchema as unknown as Prisma.InputJsonValue,
        sampleInput: sample.sampleInput as Prisma.InputJsonValue,
        maxExecutionMs: 30_000,
      },
    })
  }
  seeded = true
}
