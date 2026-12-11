// Business Profile content updates (W3 Task 13): pure helpers shared by the payload rules, the card,
// the propose tool and the executor. Client-safe: no imports but the type-only GBP shapes, so
// kinds.ts and preview.ts can use it (kinds.test.ts walks the import graph).
//
// Google's Business Information API v1, public reference pages:
//   https://developers.google.com/my-business/reference/businessinformation/rest/v1/locations/patch
//   https://developers.google.com/my-business/reference/businessinformation/rest/v1/accounts.locations
// The reference doesn't list the allowed update mask paths. Step 0 (2026-12-10): no live validateOnly
// call was made (no go-ahead, no test listing), so the description keeps the spec's sub-path
// `profile.description`. If Google refuses it, switch PROFILE_MASK_PATH.description to `profile`
// (Profile holds only `description`, so it is equivalent); profile-patch.test.ts pins the mapping.
import type { GbpCategoryInfo, GbpLocationProfile, GbpServiceType } from './types'

export const PROFILE_FIELDS = ['description', 'categories', 'regularHours', 'specialHours', 'services'] as const
export type ProfileField = (typeof PROFILE_FIELDS)[number]

export type GbpProfileMaskPath = 'profile.description' | 'categories' | 'regularHours' | 'specialHours' | 'serviceItems'

export const PROFILE_MASK_PATH: Record<ProfileField, GbpProfileMaskPath> = {
  description: 'profile.description',
  categories: 'categories',
  regularHours: 'regularHours',
  specialHours: 'specialHours',
  services: 'serviceItems',
}

export const PROFILE_FIELD_LABEL: Record<ProfileField, string> = {
  description: 'Description',
  categories: 'Categories',
  regularHours: 'Regular hours',
  specialHours: 'Special hours',
  services: 'Services',
}

export const WEEK_DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const
export type WeekDay = (typeof WEEK_DAYS)[number]
const DAY_LABEL: Record<WeekDay, string> = {
  MONDAY: 'Monday',
  TUESDAY: 'Tuesday',
  WEDNESDAY: 'Wednesday',
  THURSDAY: 'Thursday',
  FRIDAY: 'Friday',
  SATURDAY: 'Saturday',
  SUNDAY: 'Sunday',
}

// ---- Google's shapes (the Location subset a profile update sends) --------------------------------

export type GoogleTimeOfDay = { hours?: number; minutes?: number }
export type GoogleDate = { year: number; month: number; day: number }
export type GoogleTimePeriod = { openDay: WeekDay; openTime: GoogleTimeOfDay; closeDay: WeekDay; closeTime: GoogleTimeOfDay }
export type GoogleSpecialHourPeriod = {
  startDate: GoogleDate
  endDate?: GoogleDate
  openTime?: GoogleTimeOfDay
  closeTime?: GoogleTimeOfDay
  closed?: boolean
}
export type GoogleMoney = { currencyCode: string; units: string; nanos: number }
export type GoogleServiceItem =
  | { structuredServiceItem: { serviceTypeId: string; description?: string }; price?: GoogleMoney }
  | {
      freeFormServiceItem: { category: string; label: { displayName: string; description?: string; languageCode: string } }
      price?: GoogleMoney
    }

export type GbpLocationPatch = {
  profile?: { description: string }
  categories?: { primaryCategory: { name: string }; additionalCategories: { name: string }[] }
  regularHours?: { periods: GoogleTimePeriod[] }
  specialHours?: { specialHourPeriods: GoogleSpecialHourPeriod[] }
  serviceItems?: GoogleServiceItem[]
}

// ---- profile values in the payload's shape ------------------------------------------------------

export type ProfilePrice = { currencyCode: string; amount: number }
export type ProfilePeriod = { day: WeekDay; open: string; close: string; closeDay?: WeekDay }
export type ProfileSpecialHours = { date: string; closed: boolean; open?: string; close?: string; endDate?: string }
export type ProfileService =
  | { kind: 'structured'; serviceTypeId: string; description?: string; price?: ProfilePrice }
  | { kind: 'freeform'; categoryId: string; name: string; description?: string; price?: ProfilePrice }

/** A profile's editable content, in the `gbp_profile_update` payload's shape (categories as ids). */
export type ProfileValues = {
  description: string
  categories: { primary: string; additional: string[] }
  regularHours: { periods: ProfilePeriod[] }
  specialHours: ProfileSpecialHours[]
  services: ProfileService[]
}

const isWeekDay = (d: string): d is WeekDay => (WEEK_DAYS as readonly string[]).includes(d)

/** Units + nanos as an amount (rounded to cents, the precision a price shows). */
function amountOf(units: string, nanos: number): number {
  const whole = Number(units) || 0
  return Math.round((whole + (nanos || 0) / 1e9) * 100) / 100
}

/** A live profile (GbpLocationProfile) as ProfileValues: prices as amounts, category ids, hours as periods. */
export function profileValuesFrom(p: GbpLocationProfile): ProfileValues {
  return {
    description: p.description ?? '',
    categories: { primary: p.primaryCategoryId ?? '', additional: [...(p.additionalCategoryIds ?? [])] },
    regularHours: {
      periods: (p.regularHours ?? []).flatMap((h) => {
        if (!isWeekDay(h.day)) return []
        const closeDay = h.closeDay && isWeekDay(h.closeDay) && h.closeDay !== h.day ? { closeDay: h.closeDay } : {}
        return [{ day: h.day, open: h.open, close: h.close, ...closeDay }]
      }),
    },
    specialHours: (p.specialHours ?? []).map((s) => ({
      date: s.date,
      closed: s.closed,
      ...(s.closed ? {} : { open: s.open ?? '', close: s.close ?? '' }),
      ...(s.endDate && s.endDate !== s.date ? { endDate: s.endDate } : {}),
    })),
    services: (p.services ?? []).map((s): ProfileService => {
      const description = s.description ? { description: s.description } : {}
      const price = s.price ? { price: { currencyCode: s.price.currencyCode, amount: amountOf(s.price.units, s.price.nanos) } } : {}
      return s.kind === 'structured'
        ? { kind: 'structured', serviceTypeId: s.serviceTypeId, ...description, ...price }
        : { kind: 'freeform', categoryId: s.categoryId, name: s.name, ...description, ...price }
    }),
  }
}

const EMPTY_VALUES: ProfileValues = {
  description: '',
  categories: { primary: '', additional: [] },
  regularHours: { periods: [] },
  specialHours: [],
  services: [],
}

/** The proposed fields a payload carries, in PROFILE_FIELDS order. */
export function proposedFields(v: Partial<Record<ProfileField, unknown>>): ProfileField[] {
  return PROFILE_FIELDS.filter((f) => v[f] !== undefined)
}

/** A partial set of values with each missing field at its empty value. */
export function withDefaults(v: Partial<ProfileValues>): ProfileValues {
  return {
    description: v.description ?? EMPTY_VALUES.description,
    categories: v.categories ?? EMPTY_VALUES.categories,
    regularHours: v.regularHours ?? EMPTY_VALUES.regularHours,
    specialHours: v.specialHours ?? EMPTY_VALUES.specialHours,
    services: v.services ?? EMPTY_VALUES.services,
  }
}

/** A profile's region and language for category reads, with the US / en fallback (service-area businesses have no region). */
export function profileLocale(p: { regionCode: string | null; languageCode: string | null }): { regionCode: string; languageCode: string } {
  return { regionCode: p.regionCode || 'US', languageCode: p.languageCode || 'en' }
}

/** The service types a set of categories allows, with a name per service type id. */
export function serviceTypesOf(categories: GbpCategoryInfo[]): {
  categories: GbpCategoryInfo[]
  serviceTypes: GbpServiceType[]
  serviceTypeNames: Record<string, string>
} {
  const serviceTypes = categories.flatMap((c) => c.serviceTypes.map((t) => ({ categoryId: c.id, serviceTypeId: t.serviceTypeId, name: t.name })))
  return { categories, serviceTypes, serviceTypeNames: Object.fromEntries(serviceTypes.map((t) => [t.serviceTypeId, t.name])) }
}

// ---- "same as" ----------------------------------------------------------------------------------

const dayIndex = (d: string) => (isWeekDay(d) ? WEEK_DAYS.indexOf(d) : 99)
const cents = (p: ProfilePrice | undefined) => (p ? `${p.currencyCode.toUpperCase()} ${Math.round(p.amount * 100)}` : null)
const cleanText = (s: unknown) =>
  typeof s === 'string'
    ? s
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((l) => l.trimEnd())
        .join('\n')
        .trim()
    : ''

function serviceKey(s: ProfileService): string {
  return s.kind === 'structured' ? `s:${s.serviceTypeId}` : `f:${s.categoryId}:${cleanText(s.name).toLowerCase()}`
}

function canonical(field: ProfileField, value: unknown): unknown {
  switch (field) {
    case 'description':
      return cleanText(value)
    case 'categories': {
      const c = (value ?? EMPTY_VALUES.categories) as ProfileValues['categories']
      return { primary: c.primary ?? '', additional: [...new Set(c.additional ?? [])].sort() }
    }
    case 'regularHours': {
      const periods = ((value ?? EMPTY_VALUES.regularHours) as ProfileValues['regularHours']).periods ?? []
      return periods
        .map((p) => ({ d: p.day, o: p.open, c: p.close, cd: p.closeDay && p.closeDay !== p.day ? p.closeDay : null }))
        .sort((a, b) => dayIndex(a.d) - dayIndex(b.d) || a.o.localeCompare(b.o) || a.c.localeCompare(b.c))
    }
    case 'specialHours': {
      const list = (value ?? []) as ProfileSpecialHours[]
      return list
        .map((s) => ({
          d: s.date,
          e: s.endDate && s.endDate !== s.date ? s.endDate : null,
          x: s.closed,
          o: s.closed ? null : (s.open ?? ''),
          c: s.closed ? null : (s.close ?? ''),
        }))
        .sort((a, b) => a.d.localeCompare(b.d) || String(a.o).localeCompare(String(b.o)))
    }
    case 'services': {
      const list = (value ?? []) as ProfileService[]
      return list
        .map((s) => ({ k: serviceKey(s), d: cleanText(s.description), p: cents(s.price) }))
        .sort((a, b) => a.k.localeCompare(b.k) || a.d.localeCompare(b.d))
    }
  }
}

/**
 * A canonical JSON of one field's value, for every "same as" check: trimmed text, periods sorted by day
 * then time, categories and services sorted, prices as cents. A missing value is the field's empty value.
 */
export function normalizeProfileField(field: ProfileField, value: unknown): string {
  return JSON.stringify(canonical(field, value))
}

// ---- Google body and mask -----------------------------------------------------------------------

/** `HH:MM` as Google's TimeOfDay, zero parts left out (`00:00` → `{}`, `24:00` → `{ hours: 24 }`). */
function timeOfDay(hhmm: string): GoogleTimeOfDay {
  const [h, m] = hhmm.split(':').map((n) => Number(n))
  return { ...(h ? { hours: h } : {}), ...(m ? { minutes: m } : {}) }
}

function googleDate(ymd: string): GoogleDate {
  const [year, month, day] = ymd.split('-').map((n) => Number(n))
  return { year, month, day }
}

function money(p: ProfilePrice): GoogleMoney {
  const c = Math.round(p.amount * 100)
  return { currencyCode: p.currencyCode.toUpperCase(), units: String(Math.floor(c / 100)), nanos: (c % 100) * 10_000_000 }
}

function serviceItem(s: ProfileService, languageCode: string): GoogleServiceItem {
  const price = s.price ? { price: money(s.price) } : {}
  const description = s.description ? { description: s.description } : {}
  if (s.kind === 'structured') return { structuredServiceItem: { serviceTypeId: s.serviceTypeId, ...description }, ...price }
  return { freeFormServiceItem: { category: s.categoryId, label: { displayName: s.name, ...description, languageCode } }, ...price }
}

/**
 * The Location body and update mask for the ticked fields (mask in PROFILE_FIELDS order). Categories
 * always carry the primary and the full additional list, since Google refuses one alone. Free-form
 * service labels take the profile's language.
 */
export function buildProfilePatch(
  after: ProfileValues,
  fields: ProfileField[],
  languageCode = 'en',
): { body: GbpLocationPatch; mask: GbpProfileMaskPath[] } {
  const body: GbpLocationPatch = {}
  const ticked = PROFILE_FIELDS.filter((f) => fields.includes(f))
  for (const f of ticked) {
    if (f === 'description') body.profile = { description: after.description }
    if (f === 'categories') {
      body.categories = {
        primaryCategory: { name: after.categories.primary },
        additionalCategories: after.categories.additional.map((name) => ({ name })),
      }
    }
    if (f === 'regularHours') {
      body.regularHours = {
        periods: after.regularHours.periods.map((p) => ({
          openDay: p.day,
          openTime: timeOfDay(p.open),
          closeDay: p.closeDay ?? p.day,
          closeTime: timeOfDay(p.close),
        })),
      }
    }
    if (f === 'specialHours') {
      body.specialHours = {
        specialHourPeriods: after.specialHours.map((s) => ({
          startDate: googleDate(s.date),
          ...(s.endDate && s.endDate !== s.date ? { endDate: googleDate(s.endDate) } : {}),
          ...(s.closed ? { closed: true } : { openTime: timeOfDay(s.open ?? '00:00'), closeTime: timeOfDay(s.close ?? '00:00') }),
        })),
      }
    }
    if (f === 'services') body.serviceItems = after.services.map((s) => serviceItem(s, languageCode))
  }
  return { body, mask: ticked.map((f) => PROFILE_MASK_PATH[f]) }
}

// ---- before / after -----------------------------------------------------------------------------

export type HoursRow = { day: string; before: string; after: string; changed: boolean }
export type ProfileDiffView = {
  description?: { before: string; after: string }
  categories?: { primaryBefore: string; primaryAfter: string; added: string[]; removed: string[]; kept: string[] }
  regularHours?: HoursRow[]
  specialHours?: { added: string[]; removed: string[]; changed: { date: string; before: string; after: string }[] }
  services?: { added: string[]; removed: string[]; changed: { name: string; before: string; after: string }[]; kept: string[] }
}
export type ProfileNames = { categoryNames?: Record<string, string>; serviceTypeNames?: Record<string, string> }

function dayText(periods: ProfilePeriod[], day: WeekDay): string {
  const mine = periods.filter((p) => p.day === day).sort((a, b) => a.open.localeCompare(b.open))
  if (mine.length === 0) return 'Closed'
  if (mine.some((p) => p.open === '00:00' && (p.close === '24:00' || (p.close === '00:00' && p.closeDay && p.closeDay !== day)))) {
    return 'Open 24 hours'
  }
  return mine.map((p) => `${p.open}–${p.close}`).join(', ')
}

function specialText(s: ProfileSpecialHours): string {
  const range = s.endDate && s.endDate !== s.date ? ` to ${s.endDate}` : ''
  return s.closed ? `Closed${range}` : `${s.open ?? ''}–${s.close ?? ''}${range}`
}

function serviceName(s: ProfileService, names: ProfileNames): string {
  return s.kind === 'freeform' ? s.name.trim() : (names.serviceTypeNames?.[s.serviceTypeId] ?? s.serviceTypeId)
}

function serviceSummary(s: ProfileService): string {
  const price = s.price ? `${s.price.currencyCode.toUpperCase()} ${s.price.amount.toFixed(2)}` : null
  return [s.description?.trim() || null, price].filter(Boolean).join(' · ') || 'No details'
}

/** The card's before → after view of the given fields; categories and services by name (ids where no name is known). */
export function profileDiff(before: ProfileValues, after: ProfileValues, fields: ProfileField[], names: ProfileNames = {}): ProfileDiffView {
  const out: ProfileDiffView = {}
  const cat = (id: string) => (id ? (names.categoryNames?.[id] ?? id) : 'None')
  for (const f of PROFILE_FIELDS.filter((x) => fields.includes(x))) {
    if (f === 'description') out.description = { before: before.description, after: after.description }
    if (f === 'categories') {
      // Added, removed and kept compare the additional lists (a primary that moves to additional is "added").
      const b = new Set(before.categories.additional)
      const a = new Set(after.categories.additional)
      out.categories = {
        primaryBefore: cat(before.categories.primary),
        primaryAfter: cat(after.categories.primary),
        added: after.categories.additional.filter((id) => !b.has(id)).map(cat),
        removed: before.categories.additional.filter((id) => !a.has(id)).map(cat),
        kept: after.categories.additional.filter((id) => b.has(id)).map(cat),
      }
    }
    if (f === 'regularHours') {
      out.regularHours = WEEK_DAYS.map((d) => {
        const bt = dayText(before.regularHours.periods, d)
        const at = dayText(after.regularHours.periods, d)
        return { day: DAY_LABEL[d], before: bt, after: at, changed: bt !== at }
      })
    }
    if (f === 'specialHours') {
      const byDate = (list: ProfileSpecialHours[]) => new Map(list.map((s) => [s.date, specialText(s)]))
      const b = byDate(before.specialHours)
      const a = byDate(after.specialHours)
      out.specialHours = {
        added: [...a].filter(([d]) => !b.has(d)).map(([d, t]) => `${d}: ${t}`),
        removed: [...b].filter(([d]) => !a.has(d)).map(([d, t]) => `${d}: ${t}`),
        changed: [...a].filter(([d, t]) => b.has(d) && b.get(d) !== t).map(([d, t]) => ({ date: d, before: b.get(d) as string, after: t })),
      }
    }
    if (f === 'services') {
      const byName = (list: ProfileService[]) => new Map(list.map((s) => [serviceName(s, names).toLowerCase(), s]))
      const b = byName(before.services)
      const a = byName(after.services)
      const same = (x: ProfileService, y: ProfileService) => normalizeProfileField('services', [x]) === normalizeProfileField('services', [y])
      out.services = {
        added: [...a].filter(([k]) => !b.has(k)).map(([, s]) => serviceName(s, names)),
        removed: [...b].filter(([k]) => !a.has(k)).map(([, s]) => serviceName(s, names)),
        changed: [...a]
          .filter(([k, s]) => b.has(k) && !same(b.get(k) as ProfileService, s))
          .map(([k, s]) => ({ name: serviceName(s, names), before: serviceSummary(b.get(k) as ProfileService), after: serviceSummary(s) })),
        kept: [...a].filter(([k, s]) => b.has(k) && same(b.get(k) as ProfileService, s)).map(([, s]) => serviceName(s, names)),
      }
    }
  }
  return out
}

// ---- after the write ----------------------------------------------------------------------------

export type FieldStatus = { field: ProfileField; status: 'applied' | 'pending' | 'changed_by_google' }

/** A mask entry covers a field when it names the field's path, a parent of it or a sub-path of it. */
function covers(entry: string, path: string): boolean {
  const e = entry.trim()
  return e === path || path.startsWith(`${e}.`) || e.startsWith(`${path}.`)
}

/** Per sent field: in Google's pending mask → pending; in its diff mask or live differs from what was sent → changed by Google; else applied. */
export function fieldStatuses(
  sent: ProfileField[],
  after: ProfileValues,
  live: ProfileValues,
  pendingMask: string[],
  diffMask: string[],
): FieldStatus[] {
  return sent.map((field) => {
    const path = PROFILE_MASK_PATH[field]
    if (pendingMask.some((m) => covers(m, path))) return { field, status: 'pending' }
    if (diffMask.some((m) => covers(m, path)) || normalizeProfileField(field, live[field]) !== normalizeProfileField(field, after[field])) {
      return { field, status: 'changed_by_google' }
    }
    return { field, status: 'applied' }
  })
}

const STATUS_TEXT: Record<FieldStatus['status'], string> = {
  applied: 'applied.',
  pending: "waiting for Google's review.",
  changed_by_google: 'Google shows a different value. Check Business Profile.',
}
export const PROFILE_VERIFY_AGAIN = 'Google wants this profile verified again. Open Business Profile to verify it.'
export const PROFILE_STATUS_UNKNOWN = "Sent. Google's status couldn't be read; check Business Profile."

/** The DONE note: one line per field, then the verify line; with an unknown status only the check line. */
export function profileResultNote(statuses: FieldStatus[], opts: { verifyAgain: boolean; statusUnknown: boolean }): string {
  if (opts.statusUnknown) return PROFILE_STATUS_UNKNOWN
  const lines = statuses.map((s) => `${PROFILE_FIELD_LABEL[s.field]}: ${STATUS_TEXT[s.status]}`)
  if (opts.verifyAgain) lines.push(PROFILE_VERIFY_AGAIN)
  return lines.join('\n')
}

/** A result note's lines with the status each one reports (null for lines that aren't a field's). */
export function parseProfileResultNote(note: string | null): { text: string; status: FieldStatus['status'] | null }[] {
  if (!note) return []
  const labels = Object.values(PROFILE_FIELD_LABEL)
  return note
    .split('\n')
    .filter((l) => l.trim())
    .map((text) => {
      const label = labels.find((l) => text.startsWith(`${l}: `))
      const rest = label ? text.slice(label.length + 2) : ''
      const status = label ? ((Object.keys(STATUS_TEXT) as FieldStatus['status'][]).find((k) => STATUS_TEXT[k] === rest) ?? null) : null
      return { text, status }
    })
}
