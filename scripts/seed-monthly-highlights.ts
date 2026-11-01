/**
 * Seed the "Monthly highlights" automation (Automations → Monthly highlights).
 * Idempotent: upserts the label skill; creates the automation only if absent.
 * Seeded DISABLED: enroll clients, try Run now on one, then enable.
 *
 * The automation branches by key (src/lib/automations/scheduler.ts →
 * src/lib/highlights/automation.ts) and drafts through the highlights pipeline;
 * the skill row only labels the runs in the history (it is never executed).
 * Run this only on code that has that branch deployed.
 *
 * Usage: npx tsx scripts/seed-monthly-highlights.ts
 */
import 'dotenv/config'
import prisma from '@/lib/prisma'
import { computeNextRun } from '@/lib/agents/skills/scheduler'
import { HIGHLIGHTS_KEY, HIGHLIGHTS_SKILL_NAME } from '@/lib/highlights/constants'

async function main() {
  const promptTemplate = [
    'Not executed. Monthly highlights are drafted by MagnetOS (src/lib/highlights/draft.ts):',
    "it reads the month's analytics, asks Claude for one paragraph per section and checks every number.",
  ].join('\n')
  const inputSchema = [
    { name: 'clientAccountId', type: 'string', required: true, description: 'ClientAccount id' },
    { name: 'clientName', type: 'string', required: true, description: 'Client business name' },
    { name: 'month', type: 'string', required: true, description: 'YYYY-MM' },
  ]

  const skill = await prisma.skill.upsert({
    where: { name: HIGHLIGHTS_SKILL_NAME },
    update: { promptTemplate, inputSchema },
    create: {
      name: HIGHLIGHTS_SKILL_NAME,
      displayName: 'Monthly highlights',
      description: "Drafts each client's monthly highlights report for team review in Project → Analytics.",
      skillType: 'PROMPT_ONLY',
      promptTemplate,
      inputSchema,
      enabled: false, // a label for the run history; never run as a plain skill
    },
  })

  const existing = await prisma.automation.findUnique({ where: { key: HIGHLIGHTS_KEY } })
  if (existing) {
    console.log('Automation already exists, left as-is.')
    return
  }
  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } })
  if (!admin) throw new Error('No ADMIN user to own the automation')
  const cronExpr = '0 18 4 * *' // 4th of the month 18:00 UTC = 2 AM PHT on the 5th
  await prisma.automation.create({
    data: {
      key: HIGHLIGHTS_KEY,
      name: 'Monthly highlights',
      description:
        "Drafts last month's highlights for every enrolled client: numbers as sentences plus a short AI summary, ready for the team to review and approve.",
      skillId: skill.id,
      cronExpr,
      enabled: false,
      digestChannel: null,
      input: {},
      nextRunAt: computeNextRun(cronExpr),
      createdById: admin.id,
    },
  })
  console.log('Created monthly-highlights automation (disabled).')
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
