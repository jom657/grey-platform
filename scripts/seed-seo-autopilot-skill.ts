/**
 * Seed the "SEO Autopilot" skill (CLAUDE_CODE, generic magnetos-runner) + a
 * weekly Automation. Idempotent: upserts the skill (the prompt is code-owned and
 * replaced on every run); creates the automation only if absent. Seeded
 * DISABLED — Scan now on a pilot client in Tools → SEO Fixes, then enable.
 *
 * MagnetOS detects the fixes; the agent only drafts them through the seo_fix_*
 * MCP tools (src/lib/seo-autopilot/mcp-tools.ts), following the seo-autopilot
 * skill in the claude-sidecar repo (.claude/skills/seo-autopilot).
 *
 * Usage: npx tsx scripts/seed-seo-autopilot-skill.ts
 */
import 'dotenv/config'
import prisma from '@/lib/prisma'
import { computeNextRun } from '@/lib/agents/skills/scheduler'
import { SEO_AUTOPILOT_KEY, SEO_AUTOPILOT_SKILL_NAME } from '@/lib/seo-autopilot/constants'

async function main() {
  const inputSchema = [
    { name: 'clientAccountId', type: 'string', required: true, description: 'ClientAccount id (injected by the scan)' },
    { name: 'clientName', type: 'string', required: true, description: 'Client business name' },
    { name: 'scanId', type: 'string', required: true, description: 'SEO Autopilot scan id (injected by the scan)' },
  ]

  const promptTemplate = [
    'You are running "SEO Autopilot" for "{{clientName}}" (clientAccountId: {{clientAccountId}}, scanId: {{scanId}}).',
    'Use the seo-autopilot skill. You are headless: nobody can answer questions. You only DRAFT fixes; MagnetOS found them and checks every draft.',
    'Tools: seo_fix_run_context and seo_fix_submit (MagnetOS MCP). Do not browse or use any other tool.',
    '',
    'Steps:',
    '1. Call seo_fix_run_context with clientAccountId {{clientAccountId}} and scanId {{scanId}}.',
    "2. Draft every candidate per the skill's references (title-meta.md, schema.md, refresh.md).",
    '3. Call seo_fix_submit once with all items. If it returns errors, fix only those items and submit again once.',
    '4. Reply with one line: "N fixes drafted".',
  ].join('\n')

  const skill = await prisma.skill.upsert({
    where: { name: SEO_AUTOPILOT_SKILL_NAME },
    update: { skillType: 'CLAUDE_CODE', claudeCodeSkillName: 'magnetos-runner', promptTemplate, inputSchema },
    create: {
      name: SEO_AUTOPILOT_SKILL_NAME,
      displayName: 'SEO Autopilot',
      description:
        "Weekly: drafts title/meta rewrites, schema and decay refreshes for a client's existing pages from the candidates MagnetOS found in GSC. The team applies them from Tools → SEO Fixes.",
      skillType: 'CLAUDE_CODE',
      claudeCodeSkillName: 'magnetos-runner',
      promptTemplate,
      inputSchema,
      enabled: true,
    },
  })

  const existing = await prisma.automation.findUnique({ where: { key: SEO_AUTOPILOT_KEY } })
  if (!existing) {
    const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, select: { id: true } })
    if (!admin) throw new Error('No ADMIN user to own the automation')
    const cronExpr = '0 18 * * 1' // Mondays 18:00 UTC = Tuesday 2 AM PHT (Monday night)
    await prisma.automation.create({
      data: {
        key: SEO_AUTOPILOT_KEY,
        name: 'SEO Autopilot',
        description:
          "Finds title/meta, schema and refresh fixes for every active client's site from GSC, drafts them, and queues them in Tools → SEO Fixes.",
        skillId: skill.id,
        cronExpr,
        enabled: false, // enable after a Scan now on a pilot client
        digestChannel: null,
        input: {},
        nextRunAt: computeNextRun(cronExpr),
        createdById: admin.id,
      },
    })
    console.log('Created seo-autopilot automation (disabled).')
  } else {
    console.log('Automation already exists — left as-is.')
  }
  console.log('Seeded seo_autopilot skill + automation')
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
