'use client'

// The approve body of a Business Profile update card (W3 Task 13): one section per changed field with
// a tick and its before → after view, the category warning (ticking Categories is the confirmation),
// the steps staff do by hand, and the last update's date. Approve sends the ticked fields. On DONE the
// card shows ProfileResultList instead: the result note's lines with a chip each.
import { useEffect, useState } from 'react'
import { AlertTriangle, Hand } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import { PROFILE_FIELD_LABEL, parseProfileResultNote, type ProfileDiffView, type ProfileField } from '@/lib/gbp/profile-patch'
import { cn } from '@/lib/utils'
import type { ApproveBodyProps } from './ActionCard'
import { CHIP } from './DeliverableCard'
import { initialProfileTicks, profileApproveOptions, shownProfileTicks, wordDiff, type WordPart } from './action-state'

const CATEGORY_WARNING = 'Changing categories can make Google ask to verify this profile again, and can change which searches it shows in.'
const SERVICES_REMOVED = 'These services will be removed from the profile.'
const WARN_BOX = 'rounded-lg bg-[var(--warn-soft)] px-2.5 py-2 text-xs text-warn'
const SUB = 'text-[11px] font-medium uppercase tracking-wide text-muted-foreground'
const NO_FIELDS: ProfileField[] = []

export function ProfileUpdateBody({ action, disabled, onChange }: ApproveBodyProps) {
  const profile = action.preview.profile
  const fields = profile?.fields ?? NO_FIELDS
  const [ticked, setTicked] = useState<ProfileField[]>(() => initialProfileTicks(fields))
  // After an edit a field may be gone from the card: its tick neither shows nor is sent.
  const shownTicks = shownProfileTicks(ticked, fields)

  useEffect(() => {
    onChange(profileApproveOptions(ticked, fields))
  }, [ticked, fields, onChange])

  if (!profile) return null
  const toggle = (f: ProfileField, on: boolean) => setTicked((t) => (on ? [...t.filter((x) => x !== f), f] : t.filter((x) => x !== f)))

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">Tick the changes to send to Google.</p>
      {fields.map((f) => {
        const id = `profile-${action.id}-${f}`
        return (
          <section key={f} className="rounded-xl border border-border p-3">
            <div className="flex items-center gap-2">
              <Checkbox id={id} checked={shownTicks.includes(f)} disabled={disabled} onCheckedChange={(v) => toggle(f, v === true)} />
              <label htmlFor={id} className={cn('text-sm font-medium text-foreground', !disabled && 'cursor-pointer')}>
                {PROFILE_FIELD_LABEL[f]}
              </label>
            </div>
            {f === 'categories' && (
              <p className={cn(WARN_BOX, 'mt-2 flex items-start gap-1.5')}>
                <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>{CATEGORY_WARNING} Ticking Categories confirms the change.</span>
              </p>
            )}
            <div className="mt-2">
              <FieldDiff field={f} diff={profile.diff} />
            </div>
          </section>
        )
      })}

      {profile.manualSteps.length > 0 && (
        <div className="rounded-xl bg-muted/50 p-3">
          <p className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <Hand className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
            Do by hand in Business Profile
          </p>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-xs text-foreground">
            {profile.manualSteps.map((s, i) => (
              <li key={i} className="break-words">
                {s}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-muted-foreground">Products can&apos;t be changed through Google&apos;s API.</p>
        </div>
      )}

      {action.lastProfileUpdateAt && (
        <p className="text-xs text-muted-foreground">
          Last profile update: <time dateTime={action.lastProfileUpdateAt}>{action.lastProfileUpdateAt.slice(0, 10)}</time>
        </p>
      )}
    </div>
  )
}

function FieldDiff({ field, diff }: { field: ProfileField; diff: ProfileDiffView }) {
  if (field === 'description' && diff.description) {
    const words = wordDiff(diff.description.before, diff.description.after)
    return (
      <div className="grid gap-2 sm:grid-cols-2">
        <TextBlock title="Before" parts={words.before} tone="bad" empty="No description" />
        <TextBlock title="After" parts={words.after} tone="good" empty="No description" />
      </div>
    )
  }
  if (field === 'categories' && diff.categories) {
    const c = diff.categories
    return (
      <div className="space-y-1.5 text-xs">
        <p className="text-foreground">
          <span className="text-muted-foreground">Primary: </span>
          {c.primaryBefore === c.primaryAfter ? (
            c.primaryAfter
          ) : (
            <>
              <span className="text-muted-foreground line-through">{c.primaryBefore}</span> → <span className="font-medium">{c.primaryAfter}</span>
            </>
          )}
        </p>
        <Chips label="Added" items={c.added} className="bg-[var(--good-soft)] text-good ring-current/25" />
        <Chips label="Removed" items={c.removed} className="bg-[var(--warn-soft)] text-warn ring-current/25" />
        <Chips label="Kept" items={c.kept} className="bg-muted text-muted-foreground ring-border" />
      </div>
    )
  }
  if (field === 'regularHours' && diff.regularHours) {
    return (
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="py-1 pr-2 font-medium">Day</th>
            <th className="py-1 pr-2 font-medium">Before</th>
            <th className="py-1 font-medium">After</th>
          </tr>
        </thead>
        <tbody>
          {diff.regularHours.map((r) => (
            <tr key={r.day} className={cn('border-t border-border', r.changed && 'bg-primary/5 font-medium')}>
              <td className="py-1 pr-2 text-foreground">
                {r.day}
                {r.changed && <span className="sr-only"> (changed)</span>}
              </td>
              <td className={cn('py-1 pr-2', r.changed ? 'text-muted-foreground line-through' : 'text-foreground')}>{r.before}</td>
              <td className="py-1 text-foreground">{r.after}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )
  }
  if (field === 'specialHours' && diff.specialHours) {
    const s = diff.specialHours
    return (
      <div className="space-y-1 text-xs text-foreground">
        <Lines label="Added" items={s.added} />
        <Lines label="Removed" items={s.removed} />
        <Lines label="Changed" items={s.changed.map((x) => `${x.date}: ${x.before} → ${x.after}`)} />
      </div>
    )
  }
  if (field === 'services' && diff.services) {
    const s = diff.services
    return (
      <div className="space-y-1.5 text-xs">
        <Chips label="Added" items={s.added} className="bg-[var(--good-soft)] text-good ring-current/25" />
        {s.removed.length > 0 && (
          <div className={WARN_BOX}>
            <p className="flex items-start gap-1.5 font-medium">
              <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
              {SERVICES_REMOVED}
            </p>
            <ul className="mt-1 list-disc pl-5">
              {s.removed.map((n) => (
                <li key={n} className="break-words">
                  {n}
                </li>
              ))}
            </ul>
          </div>
        )}
        <Lines label="Changed" items={s.changed.map((x) => `${x.name}: ${x.before} → ${x.after}`)} />
        {s.kept.length > 0 && <p className="text-muted-foreground">{s.kept.length} unchanged: {s.kept.join(', ')}</p>}
      </div>
    )
  }
  return null
}

function TextBlock({ title, parts, tone, empty }: { title: string; parts: WordPart[]; tone: 'good' | 'bad'; empty: string }) {
  const mark = tone === 'good' ? 'rounded-sm bg-[var(--good-soft)] text-good' : 'rounded-sm bg-[var(--bad-soft)] text-bad line-through'
  return (
    <div className="rounded-lg bg-muted/50 p-2.5">
      <p className={SUB}>{title}</p>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">
        {parts.length === 0 ? (
          <span className="text-muted-foreground">{empty}</span>
        ) : (
          parts.map((p, i) => (
            <span key={i} className={p.changed ? mark : undefined}>
              {p.text}
            </span>
          ))
        )}
      </p>
    </div>
  )
}

function Chips({ label, items, className }: { label: string; items: string[]; className: string }) {
  if (items.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-muted-foreground">{label}:</span>
      {items.map((n) => (
        <span key={n} className={cn(CHIP, className)}>
          {n}
        </span>
      ))}
    </div>
  )
}

function Lines({ label, items }: { label: string; items: string[] }) {
  if (items.length === 0) return null
  return (
    <div>
      <p className="text-muted-foreground">{label}:</p>
      <ul className="list-disc pl-5">
        {items.map((t) => (
          <li key={t} className="break-words">
            {t}
          </li>
        ))}
      </ul>
    </div>
  )
}

const RESULT_CHIP = {
  applied: { label: 'applied', className: 'bg-[var(--good-soft)] text-good ring-current/25' },
  pending: { label: "waiting for Google's review", className: 'bg-primary/10 text-primary ring-primary/25' },
  changed_by_google: { label: 'changed by Google', className: 'bg-[var(--warn-soft)] text-warn ring-current/25' },
} as const

/** A DONE profile update's result note: one row per field with its status chip, then any other line. */
export function ProfileResultList({ note }: { note: string }) {
  const lines = parseProfileResultNote(note)
  return (
    <ul className="min-w-0 flex-1 space-y-1 text-xs text-foreground">
      {lines.map((l, i) => {
        const field = l.status ? l.text.split(': ')[0] : null
        return (
          <li key={i} className="flex flex-wrap items-center gap-2 break-words">
            {l.status && field ? (
              <>
                <span>{field}</span>
                <span className={cn(CHIP, RESULT_CHIP[l.status].className)}>{RESULT_CHIP[l.status].label}</span>
                {l.status === 'changed_by_google' && <span className="text-muted-foreground">Check Business Profile.</span>}
              </>
            ) : (
              <span className={cn(l.text.includes('verified again') && 'text-warn')}>{l.text}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
