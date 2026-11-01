'use client'

import type { LucideIcon } from 'lucide-react'
import {
  Info,
  CalendarClock,
  Filter,
  Workflow,
  Bell,
  Ban,
  Wallet,
  CheckCircle2,
} from 'lucide-react'

type Automation = {
  key: string
  name: string
  cronExpr: string
  digestChannel: string | null
  enabled: boolean
}

type Block = {
  icon: LucideIcon
  title: string
  accent: string // tailwind text color for the icon
  intro?: string
  items: string[]
}

const CRON_LABELS: Record<string, string> = {
  '0 18 * * *': 'Daily · 2 AM PHT',
  '0 * * * *': 'Every hour',
  '0 18 * * 1': 'Weekly · Monday',
  '0 18 1 * *': 'Monthly · 1st, 2 AM PHT',
  '0 18 4 * *': 'Monthly · 4th, 2 AM PHT (5th)',
}
const cronLabel = (expr: string) => CRON_LABELS[expr] ?? expr

function buildBlocks(a: Automation): Block[] {
  const schedule = cronLabel(a.cronExpr)
  const status = a.enabled ? 'Active — runs on schedule' : 'Paused — will not run on schedule until enabled'
  const channel = a.digestChannel ? `#${a.digestChannel}` : 'the configured Discord channel'

  if (a.key === 'website-maintenance') {
    return [
      {
        icon: Info,
        title: 'What it is',
        accent: 'text-primary',
        items: [
          'A monthly, hands-off website health pass for every enrolled client.',
          "It runs the automatable public-URL checks AND spins up that month's maintenance board on the client's project, so the team only has to do the manual half.",
          'All checks are read-only — it never logs into or modifies the live website.',
        ],
      },
      {
        icon: CalendarClock,
        title: 'When it runs',
        accent: 'text-sky-500',
        items: [
          `Schedule: ${schedule} (editable on the Settings tab).`,
          `Status: ${status}.`,
          'It can also be run for a single client on demand via the “Run now” button on the Clients tab.',
        ],
      },
      {
        icon: Filter,
        title: 'Which clients it runs for',
        accent: 'text-amber-500',
        intro: 'A client is only included when ALL of these are true:',
        items: [
          'Enrolled on the Clients tab (the toggle is on).',
          'Client status is Active — Cancelled / archived clients are skipped everywhere.',
          'Has AI Context on file (brand/business info).',
          'Has a website AND a linked project — otherwise that client is skipped with “skipped (no website)” / “skipped (no linked project)”.',
        ],
      },
      {
        icon: Workflow,
        title: 'What it does for each client',
        accent: 'text-emerald-500',
        intro: 'An AI agent (Claude, via the Claude Code sidecar) works through these steps per client:',
        items: [
          '1. Resolves the client’s website + linked project.',
          '2. Creates that month’s board on the project from the “Website Maintenance -Quarterly” template.',
          '3. Runs the public-URL checks: PageSpeed / Core Web Vitals (mobile + desktop), SSL validity & expiry, 404s & redirect chains, page metadata (title / description / one H1), alt-text detection, and a Drive review for new client submissions.',
          '4. Writes a full report into a “📋 Monthly Report” task on that board and ticks the automated subtasks that passed.',
          '5. Returns a one-line result for the notifications below.',
        ],
      },
      {
        icon: Bell,
        title: 'What notifications it sends',
        accent: 'text-primary',
        items: [
          `Per client (opt-in): if a client has the Discord toggle ON (the bell icon on the Clients tab), that client's summary + board link is posted to ${channel} the moment it finishes — on both the scheduled run and a manual "Run now".`,
          `End of run: one aggregate summary (totals + one line per client) is always posted to ${channel}.`,
          'This automation does NOT message clients on WhatsApp — it only posts to Discord and writes to the board.',
        ],
      },
      {
        icon: Ban,
        title: 'What it does NOT do',
        accent: 'text-rose-500',
        intro: 'These stay a manual job inside the board it creates:',
        items: [
          'WordPress-login work — plugin / theme / core updates, user-role review, alt-text & metadata fixes, Wordfence security scan.',
          'Deep GSC / Ahrefs audits.',
          'It never edits the live site — detection and reporting only.',
        ],
      },
      {
        icon: Wallet,
        title: 'Cost',
        accent: 'text-muted-foreground',
        items: [
          'Runs on the Claude Code sidecar, billed against the agency’s Max subscription — not per-token API usage.',
        ],
      },
    ]
  }

  if (a.key === 'monthly-highlights') {
    return [
      {
        icon: Info,
        title: 'What it is',
        accent: 'text-primary',
        items: [
          "Drafts each client's monthly report for Project → Analytics → Monthly highlights: last month's numbers as sentences plus a short AI summary per section (website, Google search, keywords, Business Profile).",
          'Nothing reaches the client until someone on the team approves the month in the project.',
        ],
      },
      {
        icon: CalendarClock,
        title: 'When it runs',
        accent: 'text-sky-500',
        items: [
          `Schedule: ${schedule} (editable on the Settings tab). Use a day after the 3rd so Google has reported the whole month.`,
          `Status: ${status}.`,
          'Run now on the Clients tab drafts last month for one client right away.',
        ],
      },
      {
        icon: Filter,
        title: 'Which clients it runs for',
        accent: 'text-amber-500',
        intro: 'A client is included when all of these are true:',
        items: [
          'Enrolled on the Clients tab (the toggle is on).',
          'Active, and linked to an analytics client. AI Context is not needed.',
          'Last month is not already being drafted, ready to review or approved. Team edits are never overwritten; a failed month is drafted again.',
        ],
      },
      {
        icon: Workflow,
        title: 'What it does for each client',
        accent: 'text-emerald-500',
        items: [
          '1. Reads last month and the month before from the analytics data (one client at a time).',
          '2. Asks Claude (Claude Code sidecar) for one short paragraph per section.',
          '3. Checks every number in the text against the data; a draft with a wrong number is retried once, then marked failed.',
          '4. Saves the month as Ready to review. The Review tab lists every client; Review opens that month in the project.',
        ],
      },
      {
        icon: Bell,
        title: 'What notifications it sends',
        accent: 'text-primary',
        items: [
          a.digestChannel
            ? `End of run: one summary to ${channel} (drafted, failed, skipped) with a link to the Review tab.`
            : 'No Discord channel set. Add "monthly-highlights" on the Settings tab for an end-of-run summary.',
        ],
      },
      {
        icon: Wallet,
        title: 'Cost',
        accent: 'text-muted-foreground',
        items: ['One Claude Code sidecar run per client per month, on the Max subscription.'],
      },
    ]
  }

  if (a.key === 'forum-mentions') {
    return [
      {
        icon: Info,
        title: 'What it is',
        accent: 'text-primary',
        items: [
          'A daily scan of Reddit and public Facebook Groups for recommendation-ask threads that match each enrolled client’s services and city.',
          'New threads are logged to this automation’s Results inbox — it never posts or comments publicly.',
        ],
      },
      {
        icon: CalendarClock,
        title: 'When it runs',
        accent: 'text-sky-500',
        items: [
          `Schedule: ${schedule} (editable on the Settings tab).`,
          `Status: ${status}.`,
          'Can also be run for a single client on demand via “Run now” on the Clients tab.',
        ],
      },
      {
        icon: Filter,
        title: 'Which clients it runs for',
        accent: 'text-amber-500',
        intro: 'A client is only included when ALL of these are true:',
        items: [
          'Enrolled on the Clients tab.',
          'Client status is Active — Cancelled / archived clients are skipped.',
          'Has AI Context on file with services + a service area (city). If none, that client is skipped.',
        ],
      },
      {
        icon: Workflow,
        title: 'What it does for each client',
        accent: 'text-emerald-500',
        intro: 'An AI agent (Claude, via the Claude Code sidecar) works through these steps per client:',
        items: [
          '1. Picks the highest-value services + primary city from the client’s AI Context.',
          '2. Pulls the client’s already-seen threads so nothing is logged twice.',
          '3. Runs a Reddit search and a Facebook Groups search for recommendation-ask phrasing.',
          '4. Keeps only genuine “looking for / recommend / who do you use” threads.',
          '5. Logs each new thread to the Results inbox.',
        ],
      },
      {
        icon: Bell,
        title: 'What notifications & actions it triggers',
        accent: 'text-primary',
        items: [
          'New threads show up in the Results inbox on this page.',
          'Per client: if that client’s WhatsApp lead-digest is turned ON (the message icon on the Clients tab), a digest of the new threads is sent to the client’s linked WhatsApp group.',
          '“Create task” on a mention lands it in that client’s Client Requests board.',
          `An end-of-run summary is posted to ${channel}.`,
        ],
      },
      {
        icon: Ban,
        title: 'What it does NOT do',
        accent: 'text-rose-500',
        items: [
          'Never comments or posts publicly on Reddit / Facebook — it only surfaces threads.',
          'Does not message clients unless that client’s WhatsApp digest toggle is on.',
        ],
      },
    ]
  }

  // Generic fallback for any other automation, assembled from its own fields.
  return [
    {
      icon: Info,
      title: 'What it is',
      accent: 'text-primary',
      items: [
        `${a.name} runs its linked skill once per schedule for each enrolled, eligible client.`,
      ],
    },
    {
      icon: CalendarClock,
      title: 'When it runs',
      accent: 'text-sky-500',
      items: [`Schedule: ${schedule}.`, `Status: ${status}.`, 'Can also be run per-client via “Run now” on the Clients tab.'],
    },
    {
      icon: Filter,
      title: 'Which clients it runs for',
      accent: 'text-amber-500',
      intro: 'A client is only included when ALL of these are true:',
      items: [
        'Enrolled on the Clients tab.',
        'Client status is Active — Cancelled / archived clients are skipped.',
        'Has AI Context on file.',
      ],
    },
    {
      icon: Bell,
      title: 'Notifications',
      accent: 'text-primary',
      items: [
        a.digestChannel
          ? `An end-of-run summary is posted to ${channel}.`
          : 'No Discord digest channel is configured for this automation.',
      ],
    },
  ]
}

export function AutomationHowItWorks({ automation }: { automation: Automation }) {
  const blocks = buildBlocks(automation)

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        A plain-language breakdown of exactly what <span className="font-medium text-foreground">{automation.name}</span>{' '}
        does when it runs — its schedule, which clients it touches, the step-by-step process, and what it deliberately
        leaves to the team.
      </p>

      <div className="grid gap-3">
        {blocks.map((block) => {
          const Icon = block.icon
          return (
            <div key={block.title} className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5 shadow-xs">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted/60 ring-1 ring-inset ring-border/60">
                  <Icon className={`h-4 w-4 ${block.accent}`} />
                </div>
                <h3 className="text-[15px] font-semibold tracking-tight">{block.title}</h3>
              </div>

              {block.intro && <p className="mt-3 text-[13px] text-muted-foreground">{block.intro}</p>}

              <ul className="mt-3 space-y-2">
                {block.items.map((item, i) => (
                  <li key={i} className="flex gap-2.5 text-[13px] leading-relaxed text-foreground/90">
                    <CheckCircle2 className={`mt-0.5 h-4 w-4 shrink-0 ${block.accent}`} />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
    </div>
  )
}
