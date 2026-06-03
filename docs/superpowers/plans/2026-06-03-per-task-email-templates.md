# Per-Task Email Templates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship admin-curated email templates that members can attach to (or pick at send time from) any task in the kanban, then send to the client in two clicks with editable preview.

**Architecture:** Static markdown templates with `{{variable}}` substitution stored in a new `EmailTemplate` Postgres table. Reuses the existing `ClientUpdate` audit model via a `kind` discriminator (`BULK_PROGRESS` | `TASK_EMAIL`). Lean new React Email component renders single-task emails. Management UI lives as a new "Email" tab on the existing `/templates` page. Member send flow lives inside `TaskModal` as a new "Email client" button → `SendTaskEmailModal`.

**Tech Stack:** Next.js 16 App Router, Prisma 7 + Postgres, React 19, NextAuth.js 5, Resend, React Email, shadcn/ui + Tailwind, Jest for unit tests.

**Spec:** [docs/superpowers/specs/2026-06-02-per-task-email-templates-design.md](../specs/2026-06-02-per-task-email-templates-design.md)

---

## Task 1: Prisma schema migration

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<timestamp>_per_task_email_templates/migration.sql` (auto-generated)

- [ ] **Step 1: Add `ClientUpdateKind` enum to schema**

Find the existing enums section in `prisma/schema.prisma` (search for `enum ClientUpdateStatus`). Add immediately after it:

```prisma
enum ClientUpdateKind {
  BULK_PROGRESS
  TASK_EMAIL
}
```

- [ ] **Step 2: Add `EmailTemplate` model**

Add a new model — place it near `ClientUpdate` (search for `model ClientUpdate {`):

```prisma
model EmailTemplate {
  id           String   @id @default(cuid())
  name         String
  description  String?
  subject      String
  bodyMarkdown String   @db.Text
  enabled      Boolean  @default(true)
  createdById  String
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt

  createdBy User           @relation("EmailTemplateCreator", fields: [createdById], references: [id])
  defaultOn Task[]         @relation("TaskDefaultEmailTemplate")
  sends     ClientUpdate[]

  @@index([enabled, name])
}
```

- [ ] **Step 3: Add `defaultEmailTemplateId` column + relation on `Task`**

Find `model Task {`. Inside it, after the existing FK columns, add:

```prisma
  defaultEmailTemplateId String?
  defaultEmailTemplate   EmailTemplate? @relation("TaskDefaultEmailTemplate", fields: [defaultEmailTemplateId], references: [id], onDelete: SetNull)
```

- [ ] **Step 4: Add `kind` + `emailTemplateId` to `ClientUpdate`**

Find `model ClientUpdate {`. Inside it, add (place near the existing `channel` field):

```prisma
  kind            ClientUpdateKind @default(BULK_PROGRESS)
  emailTemplateId String?
  emailTemplate   EmailTemplate?   @relation(fields: [emailTemplateId], references: [id], onDelete: SetNull)
```

- [ ] **Step 5: Add `emailTemplatesCreated` back-relation on `User`**

Find `model User {`. Add a back-relation row near the other relations:

```prisma
  emailTemplatesCreated EmailTemplate[] @relation("EmailTemplateCreator")
```

- [ ] **Step 6: Generate and apply the migration**

Run:

```bash
npx prisma migrate dev --name per_task_email_templates
```

Expected: Prisma generates a new SQL migration, applies it to the dev DB, regenerates the client. New `EmailTemplate` table created; `Task` and `ClientUpdate` get the new columns; `ClientUpdateKind` enum created.

- [ ] **Step 7: Verify the generated client compiles**

Run:

```bash
npx tsc --noEmit
```

Expected: no errors. The new `Prisma.EmailTemplate` type is available; `prisma.emailTemplate` is reachable; existing code still compiles because `kind` defaults to `BULK_PROGRESS` on existing rows.

- [ ] **Step 8: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(email-templates): add EmailTemplate model + Task/ClientUpdate columns

$(cat <<'EOF'
Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: Pure variable substitution function

**Files:**
- Create: `src/lib/email-templates/substitute.ts`
- Create: `src/lib/email-templates/__tests__/substitute.test.ts`

- [ ] **Step 1: Write the failing test**

Create `src/lib/email-templates/__tests__/substitute.test.ts`:

```ts
import { substituteVariables, parseFirstNameFromEmail } from '../substitute'

describe('substituteVariables', () => {
  it('replaces a single token with its value', () => {
    expect(substituteVariables('Hello {{name}}', { name: 'Sam' })).toBe('Hello Sam')
  })

  it('replaces multiple distinct tokens', () => {
    expect(
      substituteVariables('{{greeting}}, {{name}}!', { greeting: 'Hi', name: 'Sam' }),
    ).toBe('Hi, Sam!')
  })

  it('replaces repeated tokens (all occurrences)', () => {
    expect(substituteVariables('{{x}} and {{x}}', { x: 'A' })).toBe('A and A')
  })

  it('leaves unknown tokens unchanged for visibility', () => {
    expect(substituteVariables('Hi {{name}}, your {{thing}}', { name: 'Sam' })).toBe(
      'Hi Sam, your {{thing}}',
    )
  })

  it('substitutes empty string for explicitly-empty values', () => {
    expect(substituteVariables('Hi {{name}}', { name: '' })).toBe('Hi ')
  })

  it('does not match tokens with internal whitespace', () => {
    expect(substituteVariables('Hi {{ name }}', { name: 'Sam' })).toBe('Hi {{ name }}')
  })

  it('does not expand nested templates from values', () => {
    // value containing {{other}} should be inserted literally, not re-substituted
    expect(
      substituteVariables('{{x}}', { x: '{{y}}', y: 'BAD' }),
    ).toBe('{{y}}')
  })

  it('handles a body with no tokens', () => {
    expect(substituteVariables('Plain text', { foo: 'bar' })).toBe('Plain text')
  })
})

describe('parseFirstNameFromEmail', () => {
  it('returns the local-part split before a dot or underscore', () => {
    expect(parseFirstNameFromEmail('sam.smith@example.com')).toBe('Sam')
    expect(parseFirstNameFromEmail('sam_smith@example.com')).toBe('Sam')
  })

  it('falls back to the whole local-part when no separator', () => {
    expect(parseFirstNameFromEmail('sam@example.com')).toBe('Sam')
  })

  it('capitalizes the first letter only', () => {
    expect(parseFirstNameFromEmail('SAM@example.com')).toBe('Sam')
    expect(parseFirstNameFromEmail('sam@example.com')).toBe('Sam')
  })

  it('returns empty string for unparseable input', () => {
    expect(parseFirstNameFromEmail(null)).toBe('')
    expect(parseFirstNameFromEmail('')).toBe('')
    expect(parseFirstNameFromEmail('no-at-sign')).toBe('')
  })

  it('strips leading numbers / weird chars from the local-part', () => {
    expect(parseFirstNameFromEmail('123sam@example.com')).toBe('Sam')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run:

```bash
npx jest src/lib/email-templates/__tests__/substitute.test.ts
```

Expected: all tests fail with "Cannot find module '../substitute'".

- [ ] **Step 3: Implement the function**

Create `src/lib/email-templates/substitute.ts`:

```ts
/**
 * Replace every `{{name}}` occurrence in `template` with `vars[name]`.
 * Rules:
 *   - Token = exactly `{{` + identifier + `}}` (no internal whitespace).
 *   - Unknown identifiers are left as-is, so authoring mistakes are visible.
 *   - Values are inserted literally — no recursive expansion.
 *   - Identifiers match /[a-zA-Z_][a-zA-Z0-9_]*/.
 */
export function substituteVariables(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g, (match, name: string) => {
    return Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : match
  })
}

/**
 * Best-effort first-name extraction from an email address — used as a
 * fallback when `Client.contactName` isn't set. Returns `""` for unparseable
 * input so it substitutes to empty rather than leaking `null`.
 */
export function parseFirstNameFromEmail(email: string | null | undefined): string {
  if (!email || typeof email !== 'string') return ''
  const at = email.indexOf('@')
  if (at <= 0) return ''
  const local = email.slice(0, at)
  // Split on . _ - then take the first alphabetic-prefixed piece.
  const pieces = local.split(/[._-]+/).filter(Boolean)
  const first = pieces[0] ?? ''
  // Strip leading non-letters (e.g., "123sam" → "sam"). Empty if nothing left.
  const cleaned = first.replace(/^[^a-zA-Z]+/, '')
  if (!cleaned) return ''
  return cleaned[0]!.toUpperCase() + cleaned.slice(1).toLowerCase()
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run:

```bash
npx jest src/lib/email-templates/__tests__/substitute.test.ts
```

Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/lib/email-templates/substitute.ts src/lib/email-templates/__tests__/substitute.test.ts
git commit -m "feat(email-templates): add pure variable substitution helper

$(cat <<'EOF'
Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: Move `AttachmentsBlock` to shared location

The existing `AttachmentsBlock` (in `client-update/components/`) is reusable by the new task-email template. Move it to `_shared/` so both templates import from a neutral location.

**Files:**
- Create: `src/lib/email-templates/_shared/attachments-block.tsx`
- Delete: `src/lib/email-templates/client-update/components/attachments-block.tsx`
- Modify: `src/lib/email-templates/client-update/client-update.tsx` (import path)

- [ ] **Step 1: Copy the file to its new home**

Create `src/lib/email-templates/_shared/attachments-block.tsx` with the exact content of the existing `src/lib/email-templates/client-update/components/attachments-block.tsx`:

```tsx
import { Img, Link, Section, Text } from '@react-email/components'
import * as React from 'react'

export interface AttachmentItem {
  id: string
  filename: string
  mimeType: string
  size: number
  url: string
}

export function AttachmentsBlock({ items }: { items: AttachmentItem[] }) {
  if (!items.length) return null
  const images = items.filter((a) => a.mimeType.startsWith('image/'))
  const others = items.filter((a) => !a.mimeType.startsWith('image/'))
  return (
    <Section style={{ margin: '20px 0' }}>
      {images.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {images.map((a) => (
            <Link key={a.id} href={a.url}>
              <Img
                src={a.url}
                alt={a.filename}
                width={280}
                style={{ borderRadius: '6px', border: '1px solid #e6ebf1' }}
              />
            </Link>
          ))}
        </div>
      )}
      {others.map((a) => (
        <div key={a.id} style={{ margin: '6px 0' }}>
          <Text style={{ margin: 0, fontSize: '13px' }}>
            📎{' '}
            <Link href={a.url} style={{ color: '#0EA5E9' }}>
              {a.filename}
            </Link>
            <span style={{ color: '#9aa6b2' }}> ({(a.size / 1024).toFixed(0)} KB)</span>
          </Text>
        </div>
      ))}
    </Section>
  )
}
```

- [ ] **Step 2: Update the existing import in `client-update.tsx`**

In `src/lib/email-templates/client-update/client-update.tsx`, change:

```tsx
import { AttachmentsBlock, type AttachmentItem } from './components/attachments-block'
```

to:

```tsx
import { AttachmentsBlock, type AttachmentItem } from '../_shared/attachments-block'
```

- [ ] **Step 3: Delete the old file**

```bash
rm src/lib/email-templates/client-update/components/attachments-block.tsx
```

- [ ] **Step 4: Type-check**

Run:

```bash
npx tsc --noEmit
```

Expected: no errors. The bulk template still renders identically — it's importing the same component from a new path.

- [ ] **Step 5: Commit**

```bash
git add src/lib/email-templates
git commit -m "refactor(email-templates): move AttachmentsBlock to _shared

$(cat <<'EOF'
Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 4: `TaskEmailTemplate` React Email component

**Files:**
- Create: `src/lib/email-templates/task-email/task-email.tsx`

- [ ] **Step 1: Implement the lean single-task template**

Create `src/lib/email-templates/task-email/task-email.tsx`:

```tsx
import { Text } from '@react-email/components'
import * as React from 'react'
import { ClientUpdateBaseLayout } from '../client-update/base-layout'
import { AttachmentsBlock, type AttachmentItem } from '../_shared/attachments-block'

export interface TaskEmailProps {
  agencyName: string
  agencyLogoUrl?: string | null
  agencyPrimaryColor?: string
  clientName: string
  subject: string
  /** Pre-rendered markdown body (already converted to HTML server-side). */
  bodyHtml: string
  inlineAttachments: AttachmentItem[]
}

export function TaskEmailTemplate(props: TaskEmailProps) {
  const {
    agencyName,
    agencyLogoUrl,
    agencyPrimaryColor = '#0EA5E9',
    clientName,
    subject,
    bodyHtml,
    inlineAttachments,
  } = props
  return (
    <ClientUpdateBaseLayout
      previewText={subject}
      agencyName={agencyName}
      agencyLogoUrl={agencyLogoUrl}
      agencyPrimaryColor={agencyPrimaryColor}
    >
      <Text style={{ fontSize: '15px', color: '#1f2a37', margin: '0 0 12px 0' }}>
        Hi {clientName},
      </Text>
      <div
        style={{ fontSize: '14px', color: '#374151', lineHeight: '1.6' }}
        dangerouslySetInnerHTML={{ __html: bodyHtml }}
      />
      <AttachmentsBlock items={inlineAttachments} />
      <Text style={{ fontSize: '14px', color: '#374151', marginTop: '24px' }}>
        Best,
        <br />
        {agencyName}
      </Text>
    </ClientUpdateBaseLayout>
  )
}

export default TaskEmailTemplate
```

- [ ] **Step 2: Type-check**

Run:

```bash
npx tsc --noEmit
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/email-templates/task-email
git commit -m "feat(email-templates): add lean TaskEmailTemplate React Email component

$(cat <<'EOF'
Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 5: `EmailTemplate` CRUD server actions

**Files:**
- Create: `src/actions/email-templates.ts`
- Create: `src/actions/__tests__/email-templates.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `src/actions/__tests__/email-templates.test.ts`:

```ts
/**
 * @jest-environment node
 */
import { listEmailTemplates } from '../email-templates'

// Mock prisma so we exercise the action's filter behavior, not the DB.
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    emailTemplate: {
      findMany: jest.fn(),
    },
  },
}))
jest.mock('@/lib/auth', () => ({ auth: jest.fn(async () => ({ user: { id: 'u1' } })) }))

import prisma from '@/lib/prisma'
const findManyMock = prisma.emailTemplate.findMany as jest.Mock

describe('listEmailTemplates', () => {
  beforeEach(() => findManyMock.mockReset())

  it('lists every template when onlyEnabled is false', async () => {
    findManyMock.mockResolvedValue([{ id: 't1' }, { id: 't2' }])
    const got = await listEmailTemplates({ onlyEnabled: false })
    expect(got).toHaveLength(2)
    expect(findManyMock.mock.calls[0]![0].where).toEqual({})
  })

  it('filters to enabled-only when onlyEnabled is true', async () => {
    findManyMock.mockResolvedValue([{ id: 't1' }])
    const got = await listEmailTemplates({ onlyEnabled: true })
    expect(got).toHaveLength(1)
    expect(findManyMock.mock.calls[0]![0].where).toEqual({ enabled: true })
  })

  it('defaults onlyEnabled to true when no opts passed', async () => {
    findManyMock.mockResolvedValue([])
    await listEmailTemplates()
    expect(findManyMock.mock.calls[0]![0].where).toEqual({ enabled: true })
  })

  it('orders by name ascending', async () => {
    findManyMock.mockResolvedValue([])
    await listEmailTemplates({ onlyEnabled: false })
    expect(findManyMock.mock.calls[0]![0].orderBy).toEqual({ name: 'asc' })
  })
})
```

- [ ] **Step 2: Run to verify failure**

Run:

```bash
npx jest src/actions/__tests__/email-templates.test.ts
```

Expected: tests fail with "Cannot find module '../email-templates'".

- [ ] **Step 3: Implement the server actions**

Create `src/actions/email-templates.ts`:

```ts
'use server'

import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { requireAdminOrManager } from '@/lib/agents/auth'

export interface EmailTemplateInput {
  name: string
  description?: string | null
  subject: string
  bodyMarkdown: string
  enabled?: boolean
}

export async function listEmailTemplates(
  opts: { onlyEnabled?: boolean } = { onlyEnabled: true },
) {
  // Any authenticated team member can read — members need this for the picker.
  const session = await auth()
  if (!session?.user?.id) throw new Error('Unauthorized')
  const onlyEnabled = opts.onlyEnabled ?? true
  return prisma.emailTemplate.findMany({
    where: onlyEnabled ? { enabled: true } : {},
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      description: true,
      subject: true,
      bodyMarkdown: true,
      enabled: true,
      createdAt: true,
      updatedAt: true,
      createdBy: { select: { name: true } },
      _count: { select: { sends: true } },
    },
  })
}

export async function getEmailTemplate(id: string) {
  const session = await auth()
  if (!session?.user?.id) throw new Error('Unauthorized')
  return prisma.emailTemplate.findUnique({ where: { id } })
}

function validateInput(input: EmailTemplateInput): void {
  if (!input.name?.trim()) throw new Error('Name is required')
  if (!input.subject?.trim()) throw new Error('Subject is required')
  if (!input.bodyMarkdown?.trim()) throw new Error('Body is required')
  if (input.name.length > 120) throw new Error('Name is too long (max 120 chars)')
  if (input.subject.length > 250) throw new Error('Subject is too long (max 250 chars)')
}

export async function createEmailTemplate(input: EmailTemplateInput) {
  const { userId } = await requireAdminOrManager()
  validateInput(input)
  const row = await prisma.emailTemplate.create({
    data: {
      name: input.name.trim(),
      description: input.description?.trim() || null,
      subject: input.subject.trim(),
      bodyMarkdown: input.bodyMarkdown,
      enabled: input.enabled ?? true,
      createdById: userId,
    },
  })
  revalidatePath('/templates')
  return row
}

export async function updateEmailTemplate(id: string, input: EmailTemplateInput) {
  await requireAdminOrManager()
  validateInput(input)
  const row = await prisma.emailTemplate.update({
    where: { id },
    data: {
      name: input.name.trim(),
      description: input.description?.trim() || null,
      subject: input.subject.trim(),
      bodyMarkdown: input.bodyMarkdown,
      enabled: input.enabled,
    },
  })
  revalidatePath('/templates')
  revalidatePath(`/templates/email/${id}/edit`)
  return row
}

export async function deleteEmailTemplate(id: string) {
  await requireAdminOrManager()
  await prisma.emailTemplate.delete({ where: { id } })
  revalidatePath('/templates')
}

export async function toggleEmailTemplate(id: string, enabled: boolean) {
  await requireAdminOrManager()
  await prisma.emailTemplate.update({ where: { id }, data: { enabled } })
  revalidatePath('/templates')
}
```

- [ ] **Step 4: Verify `requireAdminOrManager` import path**

Run:

```bash
npx grep -rn "export.*requireAdminOrManager" src/lib | head -3
```

Confirm the path is `@/lib/agents/auth` (matches existing pattern). If not, adjust the import in `email-templates.ts`.

- [ ] **Step 5: Run tests**

Run:

```bash
npx jest src/actions/__tests__/email-templates.test.ts
```

Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add src/actions/email-templates.ts src/actions/__tests__/email-templates.test.ts
git commit -m "feat(email-templates): add CRUD server actions

$(cat <<'EOF'
Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 6: `resolveTaskEmailTemplate` server actions

The substituted-subject/body resolver. Used by both the member modal (against real task data) and the admin editor preview (against synthetic data).

**Files:**
- Modify: `src/actions/email-templates.ts` (append two actions)
- Create: `src/actions/__tests__/resolve-email-template.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `src/actions/__tests__/resolve-email-template.test.ts`:

```ts
/**
 * @jest-environment node
 */
import { resolveTaskEmailTemplateSynthetic } from '../email-templates'

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    emailTemplate: { findUnique: jest.fn() },
  },
}))
jest.mock('@/lib/auth', () => ({ auth: jest.fn(async () => ({ user: { id: 'u1' } })) }))

import prisma from '@/lib/prisma'
const findUniqueMock = prisma.emailTemplate.findUnique as jest.Mock

describe('resolveTaskEmailTemplateSynthetic', () => {
  beforeEach(() => findUniqueMock.mockReset())

  it('substitutes synthetic example values into the template', async () => {
    findUniqueMock.mockResolvedValue({
      id: 't1',
      subject: 'Your {{task_title}} is live!',
      bodyMarkdown: 'Hi {{client_first_name}}, we shipped {{task_title}}.',
      enabled: true,
    })
    const got = await resolveTaskEmailTemplateSynthetic('t1')
    expect(got.subject).toBe('Your Sample task is live!')
    expect(got.body).toBe('Hi Sam, we shipped Sample task.')
  })

  it('throws when the template does not exist', async () => {
    findUniqueMock.mockResolvedValue(null)
    await expect(resolveTaskEmailTemplateSynthetic('missing')).rejects.toThrow(
      'Template not found',
    )
  })
})
```

- [ ] **Step 2: Append to `src/actions/email-templates.ts`**

Append at the bottom of `src/actions/email-templates.ts`:

```ts
import { substituteVariables, parseFirstNameFromEmail } from '@/lib/email-templates/substitute'

const AGENCY_NAME = process.env.AGENCY_NAME ?? 'Magnet Marketing'

function buildSyntheticVars(): Record<string, string> {
  return {
    task_title: 'Sample task',
    task_description: 'A short description of what was done.',
    task_url: 'https://example.com/projects/sample/tasks/sample',
    client_name: 'Acme Co',
    client_first_name: 'Sam',
    agency_name: AGENCY_NAME,
  }
}

export interface ResolvedTemplate {
  subject: string
  body: string
}

export async function resolveTaskEmailTemplateSynthetic(
  templateId: string,
): Promise<ResolvedTemplate> {
  const session = await auth()
  if (!session?.user?.id) throw new Error('Unauthorized')
  const tpl = await prisma.emailTemplate.findUnique({ where: { id: templateId } })
  if (!tpl) throw new Error('Template not found')
  const vars = buildSyntheticVars()
  return {
    subject: substituteVariables(tpl.subject, vars),
    body: substituteVariables(tpl.bodyMarkdown, vars),
  }
}

export async function resolveTaskEmailTemplate(
  taskId: string,
  templateId: string,
): Promise<ResolvedTemplate> {
  const session = await auth()
  if (!session?.user?.id) throw new Error('Unauthorized')

  const [task, tpl] = await Promise.all([
    prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        title: true,
        description: true,
        column: { select: { project: { select: { id: true } } } },
      },
    }),
    prisma.emailTemplate.findUnique({ where: { id: templateId } }),
  ])
  if (!task) throw new Error('Task not found')
  if (!tpl) throw new Error('Template not found')

  const projectId = task.column.project.id

  // Resolve client off the project's primary clientLink.
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { clientLinks: { include: { client: true } } },
  })
  const client = project?.clientLinks[0]?.client ?? null

  const vars: Record<string, string> = {
    task_title: task.title,
    task_description: task.description ?? '',
    task_url: `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/projects/${projectId}?taskId=${task.id}`,
    client_name: client?.name ?? '',
    client_first_name:
      (client && (client as { contactName?: string | null }).contactName) ||
      parseFirstNameFromEmail(client?.contactEmail ?? null),
    agency_name: AGENCY_NAME,
  }

  return {
    subject: substituteVariables(tpl.subject, vars),
    body: substituteVariables(tpl.bodyMarkdown, vars),
  }
}
```

> **NOTE for implementer:** `Client.contactName` may not exist on the schema yet. Before running tests, grep for it: `grep -n "contactName" prisma/schema.prisma`. If it's missing, drop the `(client && (client as ...).contactName) || ` portion and just use `parseFirstNameFromEmail(client?.contactEmail ?? null)`.

- [ ] **Step 3: Run tests**

```bash
npx jest src/actions/__tests__/resolve-email-template.test.ts
```

Expected: all pass.

- [ ] **Step 4: Commit**

```bash
git add src/actions/email-templates.ts src/actions/__tests__/resolve-email-template.test.ts
git commit -m "feat(email-templates): add resolve actions for substituted preview

$(cat <<'EOF'
Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 7: Convert `/templates` page to tabbed surface

**Files:**
- Modify: `src/app/(dashboard)/templates/page.tsx`
- Create: `src/components/templates/TemplatesTabs.tsx`
- Create: `src/components/templates/email/EmailTemplatesList.tsx`

- [ ] **Step 1: Implement the tab switcher**

Create `src/components/templates/TemplatesTabs.tsx`:

```tsx
'use client'

import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'

const TABS = [
  { id: 'project', label: 'Project templates' },
  { id: 'email', label: 'Email templates' },
] as const
type TabId = (typeof TABS)[number]['id']

export function TemplatesTabs({ active }: { active: TabId }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()

  function setTab(next: TabId) {
    const sp = new URLSearchParams(params.toString())
    if (next === 'project') sp.delete('tab')
    else sp.set('tab', next)
    const qs = sp.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname)
  }

  return (
    <div className="flex items-center gap-1 border-b border-border/60">
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => setTab(t.id)}
          className={cn(
            'px-3 py-2 text-[13px] font-medium border-b-2 -mb-px transition-colors',
            t.id === active
              ? 'border-primary text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

export type { TabId }
```

- [ ] **Step 2: Implement the email tab list view**

Create `src/components/templates/email/EmailTemplatesList.tsx`:

```tsx
'use client'

import Link from 'next/link'
import { Plus, Mail } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { toggleEmailTemplate, deleteEmailTemplate } from '@/actions/email-templates'
import { useTransition } from 'react'
import { toast } from 'sonner'

interface EmailTemplateRow {
  id: string
  name: string
  description: string | null
  enabled: boolean
  updatedAt: Date
  _count: { sends: number }
}

export function EmailTemplatesList({ templates }: { templates: EmailTemplateRow[] }) {
  const [pending, startTransition] = useTransition()

  function handleToggle(id: string, next: boolean) {
    startTransition(async () => {
      try {
        await toggleEmailTemplate(id, next)
        toast.success(next ? 'Template enabled' : 'Template disabled')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Toggle failed')
      }
    })
  }
  function handleDelete(id: string, name: string) {
    if (!confirm(`Delete "${name}"? Sent emails referencing it stay in the audit log.`)) return
    startTransition(async () => {
      try {
        await deleteEmailTemplate(id)
        toast.success('Template deleted')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Delete failed')
      }
    })
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          Reusable email templates members can send from any task card.
        </p>
        <Button asChild size="sm">
          <Link href="/templates/email/new" className="gap-1.5">
            <Plus className="h-4 w-4" />
            New email template
          </Link>
        </Button>
      </div>

      {templates.length === 0 ? (
        <Card className="p-12 text-center">
          <Mail className="h-8 w-8 mx-auto mb-3 text-muted-foreground" />
          <p className="font-medium">No email templates yet</p>
          <p className="text-sm text-muted-foreground mt-1 mb-4">
            Create your first template so members can ping the client when a task is done.
          </p>
          <Button asChild>
            <Link href="/templates/email/new">Create template</Link>
          </Button>
        </Card>
      ) : (
        <Card className="!py-0 overflow-hidden">
          <ul className="divide-y divide-border/50">
            {templates.map((t) => (
              <li key={t.id} className="px-4 py-3 flex items-center gap-3">
                <Mail className="h-4 w-4 text-muted-foreground shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="font-medium text-sm truncate">{t.name}</p>
                    {!t.enabled && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold bg-muted text-muted-foreground">
                        Disabled
                      </span>
                    )}
                  </div>
                  {t.description && (
                    <p className="text-[12px] text-muted-foreground truncate">{t.description}</p>
                  )}
                  <p className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                    Used {t._count.sends} time{t._count.sends === 1 ? '' : 's'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => handleToggle(t.id, !t.enabled)}
                  >
                    {t.enabled ? 'Disable' : 'Enable'}
                  </Button>
                  <Button asChild variant="ghost" size="sm">
                    <Link href={`/templates/email/${t.id}/edit`}>Edit</Link>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => handleDelete(t.id, t.name)}
                    className="text-rose-500 hover:text-rose-500 hover:bg-rose-500/10"
                  >
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
```

- [ ] **Step 3: Rewrite the page to read `?tab=` and render the right surface**

Replace `src/app/(dashboard)/templates/page.tsx` with:

```tsx
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { getTemplates } from '@/actions/templates'
import { listEmailTemplates } from '@/actions/email-templates'
import { TemplateList } from '@/components/template/template-list'
import { TemplatesTabs, type TabId } from '@/components/templates/TemplatesTabs'
import { EmailTemplatesList } from '@/components/templates/email/EmailTemplatesList'

interface PageProps {
  searchParams: Promise<{ tab?: string }>
}

export default async function TemplatesPage({ searchParams }: PageProps) {
  const session = await auth()
  if (!session?.user) redirect('/login')

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (currentUser?.role !== 'ADMIN' && currentUser?.role !== 'MANAGER') {
    redirect('/dashboard')
  }

  const sp = await searchParams
  const active: TabId = sp.tab === 'email' ? 'email' : 'project'

  const projectTemplates = active === 'project' ? await getTemplates() : []
  const emailTemplates = active === 'email' ? await listEmailTemplates({ onlyEnabled: false }) : []

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Templates</h1>
        <p className="text-muted-foreground">
          {active === 'project'
            ? 'Reusable project scaffolds — pre-defined cards, subtasks, and assignments.'
            : 'Reusable email templates members can send from any task card.'}
        </p>
      </div>

      <TemplatesTabs active={active} />

      {active === 'project' ? (
        <TemplateList templates={projectTemplates} />
      ) : (
        <EmailTemplatesList templates={emailTemplates} />
      )}
    </div>
  )
}
```

- [ ] **Step 4: Type-check**

```bash
npx tsc --noEmit
```

Expected: no errors. `EmailTemplatesList` props match what `listEmailTemplates` returns (note `_count.sends` is included in the select).

- [ ] **Step 5: Manual smoke test**

```bash
npm run dev
```

Open `http://localhost:3000/templates` — should default to Project Templates tab (existing UI). Click "Email templates" tab — URL becomes `?tab=email`, list is empty, primary button "New email template" visible. Refresh → still on email tab. Click "Project templates" → URL drops the param. Both light + dark modes.

- [ ] **Step 6: Commit**

```bash
git add src/app/\(dashboard\)/templates/page.tsx src/components/templates
git commit -m "feat(templates): add Email tab to /templates page

$(cat <<'EOF'
Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 8: Email template editor (create + edit forms)

**Files:**
- Create: `src/components/templates/email/EmailTemplateEditor.tsx`
- Create: `src/app/(dashboard)/templates/email/new/page.tsx`
- Create: `src/app/(dashboard)/templates/email/[id]/edit/page.tsx`
- Create: `src/app/api/email-templates/preview-synthetic/route.ts`

- [ ] **Step 1: Implement the preview render route**

Create `src/app/api/email-templates/preview-synthetic/route.ts`:

```ts
import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import * as React from 'react'
import { TaskEmailTemplate } from '@/lib/email-templates/task-email/task-email'
import { renderMarkdownToHtml } from '@/lib/markdown'

const AGENCY_NAME = process.env.AGENCY_NAME ?? 'Magnet Marketing'
const AGENCY_LOGO_URL = process.env.AGENCY_LOGO_URL ?? null
const AGENCY_PRIMARY_COLOR = process.env.AGENCY_PRIMARY_COLOR ?? '#0EA5E9'

export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await req.json()) as { subject?: string; bodyMarkdown?: string }
  const subject = (body.subject ?? '').slice(0, 500)
  const md = (body.bodyMarkdown ?? '').slice(0, 50_000)

  const bodyHtml = renderMarkdownToHtml(md)
  const reactEl = React.createElement(TaskEmailTemplate, {
    agencyName: AGENCY_NAME,
    agencyLogoUrl: AGENCY_LOGO_URL,
    agencyPrimaryColor: AGENCY_PRIMARY_COLOR,
    clientName: 'Acme Co',
    subject,
    bodyHtml,
    inlineAttachments: [],
  })
  const { render } = await import('@react-email/components')
  const html = await render(reactEl)
  return NextResponse.json({ html })
}
```

- [ ] **Step 2: Implement the editor component**

Create `src/components/templates/email/EmailTemplateEditor.tsx`:

```tsx
'use client'

import { useState, useEffect, useRef, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { createEmailTemplate, updateEmailTemplate, resolveTaskEmailTemplateSynthetic } from '@/actions/email-templates'

const VARIABLE_CHIPS = [
  'task_title',
  'task_description',
  'task_url',
  'client_name',
  'client_first_name',
  'agency_name',
] as const

interface ExistingTemplate {
  id: string
  name: string
  description: string | null
  subject: string
  bodyMarkdown: string
  enabled: boolean
}

interface Props {
  mode: 'create' | 'edit'
  template?: ExistingTemplate
}

export function EmailTemplateEditor({ mode, template }: Props) {
  const router = useRouter()
  const [name, setName] = useState(template?.name ?? '')
  const [description, setDescription] = useState(template?.description ?? '')
  const [subject, setSubject] = useState(template?.subject ?? '')
  const [body, setBody] = useState(template?.bodyMarkdown ?? '')
  const [enabled, setEnabled] = useState(template?.enabled ?? true)
  const [pending, startTransition] = useTransition()

  const [previewHtml, setPreviewHtml] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const previewSeq = useRef(0)
  const bodyRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!subject.trim() || !body.trim()) {
      setPreviewHtml(null)
      return
    }
    const seq = ++previewSeq.current
    setPreviewLoading(true)
    const timer = setTimeout(async () => {
      try {
        // Substitute synthetic vars first using whatever the user has typed.
        // We send the AS-AUTHORED template to the server; it returns the
        // fully rendered HTML.
        const res = await fetch('/api/email-templates/preview-synthetic', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subject: substituteSynthetic(subject),
            bodyMarkdown: substituteSynthetic(body),
          }),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as { html: string }
        if (seq === previewSeq.current) setPreviewHtml(data.html)
      } catch (err) {
        if (seq === previewSeq.current) {
          setPreviewHtml(
            `<div style="padding:24px;color:#9ca3af;font:13px sans-serif">Preview failed: ${
              err instanceof Error ? err.message : 'unknown error'
            }</div>`,
          )
        }
      } finally {
        if (seq === previewSeq.current) setPreviewLoading(false)
      }
    }, 400)
    return () => clearTimeout(timer)
  }, [subject, body])

  function insertVariable(name: string) {
    const ta = bodyRef.current
    if (!ta) return
    const before = body.slice(0, ta.selectionStart)
    const after = body.slice(ta.selectionEnd)
    const token = `{{${name}}}`
    setBody(before + token + after)
    requestAnimationFrame(() => {
      ta.focus()
      const pos = before.length + token.length
      ta.setSelectionRange(pos, pos)
    })
  }

  function handleSubmit() {
    startTransition(async () => {
      try {
        const input = {
          name,
          description: description || null,
          subject,
          bodyMarkdown: body,
          enabled,
        }
        if (mode === 'edit' && template) {
          await updateEmailTemplate(template.id, input)
          toast.success('Template updated')
        } else {
          await createEmailTemplate(input)
          toast.success('Template created')
        }
        router.push('/templates?tab=email')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Save failed')
      }
    })
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="name">Name</Label>
          <Input
            id="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Blog post published"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="description">Description</Label>
          <Input
            id="description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Use when a blog post goes live on the client's site"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="subject">Subject</Label>
          <Input
            id="subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="{{task_title}} is now live"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="body">Body (markdown)</Label>
          <Textarea
            id="body"
            ref={bodyRef}
            rows={14}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className="font-mono text-[12.5px] leading-relaxed"
            placeholder="Hi {{client_first_name}},&#10;&#10;We just published {{task_title}}..."
          />
          <div className="flex flex-wrap gap-1.5 pt-1">
            <span className="text-[11px] text-muted-foreground self-center">Insert:</span>
            {VARIABLE_CHIPS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => insertVariable(v)}
                className="text-[11px] px-2 py-0.5 rounded-full bg-muted hover:bg-muted/70 font-mono"
              >
                {v}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <input
            id="enabled"
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <Label htmlFor="enabled" className="cursor-pointer">
            Enabled — members can pick this template
          </Label>
        </div>
        <div className="flex gap-2 pt-2">
          <Button variant="ghost" onClick={() => router.push('/templates?tab=email')}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={pending}>
            {pending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
            {mode === 'edit' ? 'Save changes' : 'Create template'}
          </Button>
        </div>
      </div>

      <div className="space-y-2">
        <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
          Live preview (synthetic data)
        </Label>
        <div className="rounded-md border border-border/60 overflow-hidden bg-background min-h-[480px]">
          {previewLoading && !previewHtml && (
            <div className="flex items-center justify-center py-16 gap-2 text-muted-foreground text-sm">
              <Loader2 className="h-4 w-4 animate-spin" />
              Rendering...
            </div>
          )}
          {previewHtml && (
            <iframe
              title="Email preview"
              sandbox=""
              srcDoc={previewHtml}
              className="w-full bg-white"
              style={{ height: 600, border: 'none' }}
            />
          )}
          {!previewHtml && !previewLoading && (
            <div className="py-16 px-4 text-center text-[12px] text-muted-foreground">
              Fill subject + body to see a preview.
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

const SYNTHETIC: Record<string, string> = {
  task_title: 'Sample task',
  task_description: 'A short description of what was done.',
  task_url: 'https://example.com/projects/sample/tasks/sample',
  client_name: 'Acme Co',
  client_first_name: 'Sam',
  agency_name: 'Magnet Marketing',
}
function substituteSynthetic(s: string): string {
  return s.replace(/\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g, (m, name) =>
    Object.prototype.hasOwnProperty.call(SYNTHETIC, name) ? SYNTHETIC[name]! : m,
  )
}
```

- [ ] **Step 3: Implement the create page**

Create `src/app/(dashboard)/templates/email/new/page.tsx`:

```tsx
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { EmailTemplateEditor } from '@/components/templates/email/EmailTemplateEditor'

export default async function NewEmailTemplatePage() {
  const session = await auth()
  if (!session?.user) redirect('/login')
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (user?.role !== 'ADMIN' && user?.role !== 'MANAGER') redirect('/dashboard')

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">New email template</h1>
        <p className="text-muted-foreground">
          Author the subject + body with variable placeholders. Preview renders against synthetic data.
        </p>
      </div>
      <EmailTemplateEditor mode="create" />
    </div>
  )
}
```

- [ ] **Step 4: Implement the edit page**

Create `src/app/(dashboard)/templates/email/[id]/edit/page.tsx`:

```tsx
import { redirect, notFound } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { getEmailTemplate } from '@/actions/email-templates'
import { EmailTemplateEditor } from '@/components/templates/email/EmailTemplateEditor'

interface PageProps {
  params: Promise<{ id: string }>
}

export default async function EditEmailTemplatePage({ params }: PageProps) {
  const session = await auth()
  if (!session?.user) redirect('/login')
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (user?.role !== 'ADMIN' && user?.role !== 'MANAGER') redirect('/dashboard')

  const { id } = await params
  const template = await getEmailTemplate(id)
  if (!template) notFound()

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Edit email template</h1>
        <p className="text-muted-foreground">{template.name}</p>
      </div>
      <EmailTemplateEditor
        mode="edit"
        template={{
          id: template.id,
          name: template.name,
          description: template.description,
          subject: template.subject,
          bodyMarkdown: template.bodyMarkdown,
          enabled: template.enabled,
        }}
      />
    </div>
  )
}
```

- [ ] **Step 5: Type-check**

```bash
npx tsc --noEmit
```

Expected: clean.

- [ ] **Step 6: Manual smoke test**

```bash
npm run dev
```

- Visit `/templates?tab=email` → click "New email template".
- Fill name/subject/body using a variable chip (`task_title`).
- Watch the right pane render after ~400ms debounce.
- Submit → toast "Template created" → redirected to list with the new row.
- Click Edit on the row → values pre-populated → change something → Save → toast "Template updated".
- Toggle Disable on a row → row shows "Disabled" badge.
- Verify in both light + dark themes.

- [ ] **Step 7: Commit**

```bash
git add src/app/api/email-templates src/app/\(dashboard\)/templates/email src/components/templates/email/EmailTemplateEditor.tsx
git commit -m "feat(email-templates): admin create/edit form with live preview

$(cat <<'EOF'
Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 9: `sendTaskEmail` server action

**Files:**
- Create: `src/actions/task-emails.ts`
- Create: `src/actions/__tests__/task-emails.test.ts`

- [ ] **Step 1: Write the failing test**

Create `src/actions/__tests__/task-emails.test.ts`:

```ts
/**
 * @jest-environment node
 */
import { __testHooks } from '../task-emails'

describe('resolveCcList', () => {
  it('returns the provided list when sendCopyToSender is false', () => {
    expect(__testHooks.resolveCcList(['a@x.com', 'b@x.com'], 'me@x.com', false)).toEqual([
      'a@x.com',
      'b@x.com',
    ])
  })

  it('appends the sender when sendCopyToSender is true', () => {
    expect(__testHooks.resolveCcList(['a@x.com'], 'me@x.com', true)).toEqual([
      'a@x.com',
      'me@x.com',
    ])
  })

  it('deduplicates (case-insensitive) when sender is already in the cc list', () => {
    expect(__testHooks.resolveCcList(['Me@x.com', 'a@x.com'], 'me@x.com', true)).toEqual([
      'Me@x.com',
      'a@x.com',
    ])
  })

  it('drops empty / whitespace entries', () => {
    expect(__testHooks.resolveCcList(['  ', '', 'a@x.com'], 'me@x.com', false)).toEqual([
      'a@x.com',
    ])
  })
})
```

- [ ] **Step 2: Run to verify failure**

```bash
npx jest src/actions/__tests__/task-emails.test.ts
```

Expected: fails with "Cannot find module '../task-emails'".

- [ ] **Step 3: Implement the send action**

Create `src/actions/task-emails.ts`:

```ts
'use server'

import * as React from 'react'
import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { requireProjectMembership } from '@/lib/agents/auth'
import { sendEmail, type SendEmailAttachment } from '@/lib/email'
import { renderMarkdownToHtml, renderMarkdownToPlainText } from '@/lib/markdown'
import { TaskEmailTemplate } from '@/lib/email-templates/task-email/task-email'
import type { Prisma } from '@prisma/client'

const AGENCY_NAME = process.env.AGENCY_NAME ?? 'Magnet Marketing'
const AGENCY_LOGO_URL = process.env.AGENCY_LOGO_URL ?? null
const AGENCY_PRIMARY_COLOR = process.env.AGENCY_PRIMARY_COLOR ?? '#0EA5E9'
const AGENCY_REPLY_TO = process.env.AGENCY_REPLY_TO ?? undefined
const IDEMPOTENCY_WINDOW_MS = 30_000
const MAX_GMAIL_ATTACH_BYTES = 25 * 1024 * 1024

export type AttachmentMode = 'inline' | 'file'
export interface AttachmentRef {
  attachmentId: string
  mode: AttachmentMode
}

export interface SendTaskEmailInput {
  taskId: string
  templateId: string
  subject: string
  bodyMarkdown: string
  ccEmails: string[]
  sendCopyToSender: boolean
  attachmentRefs: AttachmentRef[]
}

export interface SendTaskEmailResult {
  id: string
  idempotent: boolean
}

function resolveCcList(
  cc: string[],
  senderEmail: string,
  sendCopy: boolean,
): string[] {
  const trimmed = cc.map((c) => c.trim()).filter((c) => c.length > 0)
  if (!sendCopy) return trimmed
  const lower = trimmed.map((c) => c.toLowerCase())
  if (lower.includes(senderEmail.toLowerCase())) return trimmed
  return [...trimmed, senderEmail]
}

// Exported for unit testing only.
export const __testHooks = { resolveCcList }

async function fetchAttachmentBytes(url: string): Promise<Buffer | null> {
  try {
    const fullUrl = url.startsWith('http')
      ? url
      : `${process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXTAUTH_URL ?? 'http://localhost:3000'}${url}`
    const res = await fetch(fullUrl)
    if (!res.ok) return null
    const ab = await res.arrayBuffer()
    return Buffer.from(ab)
  } catch {
    return null
  }
}

export async function sendTaskEmail(input: SendTaskEmailInput): Promise<SendTaskEmailResult> {
  // 1. Load task + project + auth.
  const task = await prisma.task.findUnique({
    where: { id: input.taskId },
    include: {
      column: { include: { project: true } },
      attachments: true,
    },
  })
  if (!task) throw new Error('Task not found')
  const projectId = task.column.project.id

  const ctx = await requireProjectMembership(projectId)
  const { client, userId } = ctx
  if (!client.contactEmail) {
    throw new Error('Client has no contact email — set it in client settings.')
  }

  // 2. Load template; reject if missing or disabled.
  const template = await prisma.emailTemplate.findUnique({ where: { id: input.templateId } })
  if (!template) throw new Error('Template no longer exists')
  if (!template.enabled) throw new Error('Template is disabled — pick another.')

  if (!input.subject.trim()) throw new Error('Subject is required.')
  if (!input.bodyMarkdown.trim()) throw new Error('Body is required.')

  // 3. Idempotency — look for a recent TASK_EMAIL ClientUpdate for this task.
  const recent = await prisma.clientUpdate.findFirst({
    where: {
      kind: 'TASK_EMAIL',
      projectId,
      status: 'SENT',
      taskLinks: { some: { taskId: input.taskId } },
    },
    orderBy: { sentAt: 'desc' },
  })
  if (
    recent &&
    recent.sentAt &&
    Date.now() - recent.sentAt.getTime() < IDEMPOTENCY_WINDOW_MS
  ) {
    return { id: recent.id, idempotent: true }
  }

  // 4. Resolve attachments.
  const refIds = input.attachmentRefs.map((r) => r.attachmentId)
  const attachments = refIds.length
    ? task.attachments.filter((a) => refIds.includes(a.id))
    : []
  const fileRefs = input.attachmentRefs.filter((r) => r.mode === 'file')
  const fileAttachments: SendEmailAttachment[] = []
  for (const ref of fileRefs) {
    const a = attachments.find((x) => x.id === ref.attachmentId)
    if (!a || !a.url) continue
    const bytes = await fetchAttachmentBytes(a.url)
    if (bytes) {
      fileAttachments.push({ filename: a.originalName, mimeType: a.mimeType, bytes })
    }
  }
  const totalFileSize = fileAttachments.reduce((s, a) => s + a.bytes.length, 0)
  if (totalFileSize > MAX_GMAIL_ATTACH_BYTES) {
    throw new Error(
      `Attached files exceed 25MB Gmail limit (${(totalFileSize / 1024 / 1024).toFixed(1)}MB)`,
    )
  }

  const inlineRefIds = new Set(
    input.attachmentRefs.filter((r) => r.mode === 'inline').map((r) => r.attachmentId),
  )
  const inlineAttachments = attachments
    .filter((a) => inlineRefIds.has(a.id))
    .map((a) => ({
      id: a.id,
      filename: a.originalName,
      mimeType: a.mimeType,
      size: a.size,
      url: a.url ?? '',
    }))

  // 5. CC list resolution.
  const sender = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true },
  })
  const ccList = resolveCcList(input.ccEmails, sender?.email ?? '', input.sendCopyToSender)

  // 6. Render.
  const bodyHtml = renderMarkdownToHtml(input.bodyMarkdown)
  const reactEl = React.createElement(TaskEmailTemplate, {
    agencyName: AGENCY_NAME,
    agencyLogoUrl: AGENCY_LOGO_URL,
    agencyPrimaryColor: AGENCY_PRIMARY_COLOR,
    clientName: client.name,
    subject: input.subject,
    bodyHtml,
    inlineAttachments,
  })
  const { render } = await import('@react-email/components')
  const finalHtml = await render(reactEl)
  const finalText = renderMarkdownToPlainText(input.bodyMarkdown)

  try {
    const sent = await sendEmail({
      to: client.contactEmail,
      cc: ccList.length ? ccList : undefined,
      subject: input.subject,
      react: reactEl,
      text: finalText,
      attachments: fileAttachments.length ? fileAttachments : undefined,
      replyTo: AGENCY_REPLY_TO,
      fromName: AGENCY_NAME,
    })
    if (!sent.success) throw new Error(sent.error ?? 'Unknown send error')

    const created = await prisma.clientUpdate.create({
      data: {
        clientId: client.id,
        projectId,
        triggeredById: userId,
        channel: 'EMAIL',
        kind: 'TASK_EMAIL',
        emailTemplateId: template.id,
        recipientEmail: client.contactEmail,
        ccEmails: ccList,
        subject: input.subject,
        bodyMarkdown: input.bodyMarkdown,
        bodyHtml: finalHtml,
        links: [] as unknown as Prisma.InputJsonValue,
        attachmentRefs: input.attachmentRefs as unknown as Prisma.InputJsonValue,
        skillsUsed: [],
        scopeSince: null,
        status: 'SENT',
        sentAt: new Date(),
        taskLinks: {
          create: [
            {
              taskId: task.id,
              taskTitle: task.title,
              category: 'completed',
              columnName: task.column.name,
              subtasksDone: 0,
              subtasksTotal: 0,
              completedSubtaskTitles: [],
            },
          ],
        },
      },
    })

    await prisma.activityLog
      .create({
        data: {
          projectId,
          userId,
          type: 'TASK_EMAIL_SENT',
          metadata: JSON.stringify({
            clientUpdateId: created.id,
            taskId: task.id,
            templateId: template.id,
            recipientEmail: client.contactEmail,
          }),
        },
      })
      .catch((err: unknown) => {
        console.warn('[task-email] activity log write failed:', err)
      })

    revalidatePath(`/projects/${projectId}`)
    return { id: created.id, idempotent: false }
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err)
    await prisma.clientUpdate
      .create({
        data: {
          clientId: client.id,
          projectId,
          triggeredById: userId,
          channel: 'EMAIL',
          kind: 'TASK_EMAIL',
          emailTemplateId: template.id,
          recipientEmail: client.contactEmail,
          ccEmails: ccList,
          subject: input.subject,
          bodyMarkdown: input.bodyMarkdown,
          bodyHtml: '',
          links: [] as unknown as Prisma.InputJsonValue,
          attachmentRefs: input.attachmentRefs as unknown as Prisma.InputJsonValue,
          skillsUsed: [],
          status: 'FAILED',
          errorMessage,
        },
      })
      .catch((logErr: unknown) => {
        console.error('[task-email] failure log write failed:', logErr)
      })
    throw new Error(errorMessage)
  }
}
```

- [ ] **Step 4: Run tests**

```bash
npx jest src/actions/__tests__/task-emails.test.ts
```

Expected: all pass.

- [ ] **Step 5: Type-check**

```bash
npx tsc --noEmit
```

Expected: clean. If `'TASK_EMAIL_SENT'` is rejected as not a valid `ActivityType`, find the `ActivityType` enum in `prisma/schema.prisma` and add `TASK_EMAIL_SENT` to it, then regenerate: `npx prisma generate`. Stash that change in this task's commit if so.

- [ ] **Step 6: Commit**

```bash
git add src/actions/task-emails.ts src/actions/__tests__/task-emails.test.ts prisma
git commit -m "feat(email-templates): add sendTaskEmail server action

$(cat <<'EOF'
Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 10: Live preview API route for the send modal

**Files:**
- Create: `src/app/api/task-emails/preview/route.ts`

- [ ] **Step 1: Implement the route**

Create `src/app/api/task-emails/preview/route.ts`:

```ts
import { NextResponse } from 'next/server'
import * as React from 'react'
import prisma from '@/lib/prisma'
import { requireProjectMembership } from '@/lib/agents/auth'
import { TaskEmailTemplate } from '@/lib/email-templates/task-email/task-email'
import { renderMarkdownToHtml } from '@/lib/markdown'

const AGENCY_NAME = process.env.AGENCY_NAME ?? 'Magnet Marketing'
const AGENCY_LOGO_URL = process.env.AGENCY_LOGO_URL ?? null
const AGENCY_PRIMARY_COLOR = process.env.AGENCY_PRIMARY_COLOR ?? '#0EA5E9'

interface PreviewBody {
  taskId: string
  subject: string
  bodyMarkdown: string
  inlineAttachmentIds: string[]
}

export async function POST(req: Request) {
  const body = (await req.json()) as PreviewBody
  if (!body.taskId) return NextResponse.json({ error: 'taskId required' }, { status: 400 })

  const task = await prisma.task.findUnique({
    where: { id: body.taskId },
    include: { column: { include: { project: true } }, attachments: true },
  })
  if (!task) return NextResponse.json({ error: 'Task not found' }, { status: 404 })

  const projectId = task.column.project.id
  const ctx = await requireProjectMembership(projectId)

  const inlineSet = new Set(body.inlineAttachmentIds ?? [])
  const inlineAttachments = task.attachments
    .filter((a) => inlineSet.has(a.id))
    .map((a) => ({
      id: a.id,
      filename: a.originalName,
      mimeType: a.mimeType,
      size: a.size,
      url: a.url ?? '',
    }))

  const bodyHtml = renderMarkdownToHtml(body.bodyMarkdown ?? '')
  const reactEl = React.createElement(TaskEmailTemplate, {
    agencyName: AGENCY_NAME,
    agencyLogoUrl: AGENCY_LOGO_URL,
    agencyPrimaryColor: AGENCY_PRIMARY_COLOR,
    clientName: ctx.client.name,
    subject: body.subject ?? '',
    bodyHtml,
    inlineAttachments,
  })
  const { render } = await import('@react-email/components')
  const html = await render(reactEl)
  return NextResponse.json({ html })
}
```

- [ ] **Step 2: Type-check**

```bash
npx tsc --noEmit
```

Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add src/app/api/task-emails
git commit -m "feat(email-templates): add live preview API for send modal

$(cat <<'EOF'
Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 11: `SendTaskEmailModal` component

**Files:**
- Create: `src/components/task/send-task-email-modal/SendTaskEmailModal.tsx`

- [ ] **Step 1: Implement the modal**

Create `src/components/task/send-task-email-modal/SendTaskEmailModal.tsx`:

```tsx
'use client'

import { useState, useEffect, useMemo, useRef, useTransition } from 'react'
import { toast } from 'sonner'
import { Loader2, Send, X, Eye, EyeOff } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { sendTaskEmail, type AttachmentMode, type AttachmentRef } from '@/actions/task-emails'
import { resolveTaskEmailTemplate, listEmailTemplates } from '@/actions/email-templates'

interface TaskAttachment {
  id: string
  filename: string
  mimeType: string
  size: number
}

interface TemplateOption {
  id: string
  name: string
  description: string | null
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  taskId: string
  clientName: string
  contactEmail: string
  defaultCcEmails: string[]
  defaultTemplateId: string | null
  attachments: TaskAttachment[]
}

const MAX_GMAIL_ATTACH_BYTES = 25 * 1024 * 1024
const formatSize = (b: number): string =>
  b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`

export function SendTaskEmailModal({
  open,
  onOpenChange,
  taskId,
  clientName,
  contactEmail,
  defaultCcEmails,
  defaultTemplateId,
  attachments,
}: Props) {
  const [templates, setTemplates] = useState<TemplateOption[]>([])
  const [templateId, setTemplateId] = useState<string | null>(defaultTemplateId)
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [edited, setEdited] = useState(false)
  const [resolveLoading, setResolveLoading] = useState(false)
  const [ccEmails, setCcEmails] = useState<string[]>(defaultCcEmails)
  const [newCc, setNewCc] = useState('')
  const [sendCopyToSender, setSendCopyToSender] = useState(false)
  const [attachmentIncluded, setAttachmentIncluded] = useState<Set<string>>(new Set())
  const [attachmentMode, setAttachmentMode] = useState<Map<string, AttachmentMode>>(new Map())
  const [pending, startTransition] = useTransition()

  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewHtml, setPreviewHtml] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const previewSeq = useRef(0)

  // Load enabled templates once when the modal opens.
  useEffect(() => {
    if (!open) return
    void (async () => {
      try {
        const list = await listEmailTemplates({ onlyEnabled: true })
        setTemplates(list.map((t) => ({ id: t.id, name: t.name, description: t.description })))
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to load templates')
      }
    })()
  }, [open])

  // Resolve subject/body whenever the picked template changes.
  useEffect(() => {
    if (!open || !templateId) return
    setResolveLoading(true)
    void (async () => {
      try {
        const r = await resolveTaskEmailTemplate(taskId, templateId)
        setSubject(r.subject)
        setBody(r.body)
        setEdited(false)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to resolve template')
      } finally {
        setResolveLoading(false)
      }
    })()
  }, [open, templateId, taskId])

  // Preview body — debounced.
  const inlineIds = useMemo(
    () =>
      Array.from(attachmentIncluded).filter(
        (id) => (attachmentMode.get(id) ?? 'inline') === 'inline',
      ),
    [attachmentIncluded, attachmentMode],
  )
  useEffect(() => {
    if (!previewOpen) return
    if (!subject.trim() || !body.trim()) {
      setPreviewHtml(null)
      return
    }
    const seq = ++previewSeq.current
    setPreviewLoading(true)
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/task-emails/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskId,
            subject,
            bodyMarkdown: body,
            inlineAttachmentIds: inlineIds,
          }),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as { html: string }
        if (seq === previewSeq.current) setPreviewHtml(data.html)
      } catch (err) {
        if (seq === previewSeq.current) {
          setPreviewHtml(
            `<div style="padding:24px;color:#9ca3af;font:13px sans-serif">Preview failed: ${
              err instanceof Error ? err.message : 'unknown'
            }</div>`,
          )
        }
      } finally {
        if (seq === previewSeq.current) setPreviewLoading(false)
      }
    }, 400)
    return () => clearTimeout(timer)
  }, [previewOpen, subject, body, inlineIds, taskId])

  function pickTemplate(next: string) {
    if (edited && next !== templateId) {
      if (!confirm('Switching templates will replace your edits. Continue?')) return
    }
    setTemplateId(next)
  }

  function addCc() {
    const trimmed = newCc.trim()
    if (!trimmed || ccEmails.includes(trimmed)) return
    setCcEmails((prev) => [...prev, trimmed])
    setNewCc('')
  }
  function removeCc(email: string) {
    setCcEmails((prev) => prev.filter((e) => e !== email))
  }

  function toggleAttachment(id: string) {
    setAttachmentIncluded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    setAttachmentMode((prev) => {
      if (prev.has(id)) return prev
      const next = new Map(prev)
      next.set(id, 'inline')
      return next
    })
  }
  function setMode(id: string, mode: AttachmentMode) {
    setAttachmentMode((prev) => {
      const next = new Map(prev)
      next.set(id, mode)
      return next
    })
  }

  const fileAttachSize = Array.from(attachmentIncluded).reduce((sum, id) => {
    if ((attachmentMode.get(id) ?? 'inline') !== 'file') return sum
    return sum + (attachments.find((a) => a.id === id)?.size ?? 0)
  }, 0)
  const overSizeLimit = fileAttachSize > MAX_GMAIL_ATTACH_BYTES

  function handleSend() {
    if (!templateId) return toast.error('Pick a template')
    if (!subject.trim()) return toast.error('Subject is required')
    if (!body.trim()) return toast.error('Body is required')

    const attachmentRefs: AttachmentRef[] = Array.from(attachmentIncluded).map((id) => ({
      attachmentId: id,
      mode: attachmentMode.get(id) ?? 'inline',
    }))

    startTransition(async () => {
      try {
        await sendTaskEmail({
          taskId,
          templateId,
          subject: subject.trim(),
          bodyMarkdown: body,
          ccEmails: ccEmails.filter((e) => e.includes('@')),
          sendCopyToSender,
          attachmentRefs,
        })
        toast.success(`Email sent to ${contactEmail}`)
        onOpenChange(false)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Send failed')
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="!max-w-3xl w-[95vw] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Send className="h-4 w-4" />
            Email client — {clientName}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-5">
          {/* Template picker */}
          <div className="space-y-2">
            <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Template
            </Label>
            <Select value={templateId ?? ''} onValueChange={pickTemplate}>
              <SelectTrigger>
                <SelectValue placeholder="Pick a template" />
              </SelectTrigger>
              <SelectContent>
                {templates.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    <div className="flex flex-col">
                      <span className="font-medium">{t.name}</span>
                      {t.description && (
                        <span className="text-[11px] text-muted-foreground">{t.description}</span>
                      )}
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {templates.length === 0 && (
              <p className="text-[11px] text-muted-foreground">
                No templates yet. Admins can create them at{' '}
                <a href="/templates?tab=email" className="underline">
                  /templates → Email
                </a>
                .
              </p>
            )}
          </div>

          {/* Recipient */}
          <div className="space-y-2">
            <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Recipient
            </Label>
            <div className="flex items-center gap-2 text-sm">
              <span className="font-medium">To:</span>
              <span className="text-foreground/80">{contactEmail}</span>
            </div>
            <div className="flex items-start gap-2 text-sm flex-wrap">
              <span className="font-medium pt-1.5">CC:</span>
              <div className="flex-1 flex flex-wrap gap-1.5 items-center">
                {ccEmails.map((cc) => (
                  <span
                    key={cc}
                    className="inline-flex items-center gap-1 text-[12px] px-2 py-0.5 rounded-full bg-muted/60 ring-1 ring-inset ring-border/60"
                  >
                    {cc}
                    <button type="button" onClick={() => removeCc(cc)} className="hover:text-rose-500">
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                <Input
                  type="email"
                  placeholder="add email"
                  value={newCc}
                  onChange={(e) => setNewCc(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addCc()
                    }
                  }}
                  onBlur={addCc}
                  className="w-44 h-7 text-[12px]"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-[12px] text-muted-foreground cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={sendCopyToSender}
                onChange={(e) => setSendCopyToSender(e.target.checked)}
              />
              Send a copy to me
            </label>
          </div>

          {/* Subject */}
          <div className="space-y-2">
            <Label htmlFor="subject" className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Subject
            </Label>
            <Input
              id="subject"
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value)
                setEdited(true)
              }}
              disabled={resolveLoading || !templateId}
            />
          </div>

          {/* Body */}
          <div className="space-y-2">
            <Label htmlFor="body" className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Body (markdown)
            </Label>
            <Textarea
              id="body"
              rows={10}
              value={body}
              onChange={(e) => {
                setBody(e.target.value)
                setEdited(true)
              }}
              disabled={resolveLoading || !templateId}
              className="font-mono text-[12.5px] leading-relaxed"
            />
          </div>

          {/* Attachments */}
          {attachments.length > 0 && (
            <div className="space-y-2">
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
                Attachments
              </Label>
              <div className="rounded-md border border-border/60 divide-y divide-border/50">
                {attachments.map((a) => {
                  const included = attachmentIncluded.has(a.id)
                  const mode = attachmentMode.get(a.id) ?? 'inline'
                  const isImage = a.mimeType.startsWith('image/')
                  return (
                    <div key={a.id} className="flex items-center gap-2 px-3 py-2">
                      <input
                        type="checkbox"
                        checked={included}
                        onChange={() => toggleAttachment(a.id)}
                        className="shrink-0"
                      />
                      <div className="text-base shrink-0" aria-hidden>
                        {isImage ? '🖼️' : '📎'}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] truncate">{a.filename}</p>
                        <p className="text-[10.5px] text-muted-foreground tabular-nums">
                          {formatSize(a.size)}
                        </p>
                      </div>
                      <Select
                        value={mode}
                        onValueChange={(v) => setMode(a.id, v as AttachmentMode)}
                        disabled={!included}
                      >
                        <SelectTrigger size="sm" className="w-32 text-[12px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="inline">Inline</SelectItem>
                          <SelectItem value="file">Attach file</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )
                })}
              </div>
              {fileAttachSize > 0 && (
                <p
                  className={
                    overSizeLimit
                      ? 'text-[11px] text-rose-500 tabular-nums'
                      : 'text-[11px] text-muted-foreground tabular-nums'
                  }
                >
                  Total attached: {formatSize(fileAttachSize)} / 25 MB Gmail limit
                  {overSizeLimit && ' — switch some to Inline to reduce'}
                </p>
              )}
            </div>
          )}

          {/* Preview */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
                Email preview
              </Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPreviewOpen((v) => !v)}
                className="gap-1.5 h-7 text-[12px]"
              >
                {previewOpen ? <><EyeOff className="h-3.5 w-3.5" /> Hide</> : <><Eye className="h-3.5 w-3.5" /> Show</>}
              </Button>
            </div>
            {previewOpen && (
              <div className="rounded-md border border-border/60 overflow-hidden bg-background">
                {previewLoading && !previewHtml && (
                  <div className="flex items-center justify-center py-12 text-muted-foreground gap-2 text-sm">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Rendering...
                  </div>
                )}
                {previewHtml && (
                  <iframe title="Email preview" sandbox="" srcDoc={previewHtml} className="w-full bg-white" style={{ height: 480, border: 'none' }} />
                )}
                {!previewHtml && !previewLoading && (
                  <div className="py-12 px-4 text-center text-[12px] text-muted-foreground">
                    Pick a template to see a preview.
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-border/60">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={handleSend} disabled={pending || !templateId || overSizeLimit}>
            {pending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin mr-1.5" />
                Sending...
              </>
            ) : (
              <>
                <Send className="h-4 w-4 mr-1.5" />
                Send
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
```

- [ ] **Step 2: Type-check**

```bash
npx tsc --noEmit
```

Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add src/components/task/send-task-email-modal
git commit -m "feat(email-templates): add SendTaskEmailModal component

$(cat <<'EOF'
Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 12: Wire `TaskModal` — button + admin default-template field

**Files:**
- Modify: `src/components/task/task-modal.tsx`
- Modify: `src/actions/tasks.ts`

- [ ] **Step 1: Read `TaskModal` to find the integration points**

```bash
npx grep -n "DialogContent\|attachments\|priority\|assignee" src/components/task/task-modal.tsx | head -40
```

Identify:
- Where the action row lives (where the new "Email client" button goes — near existing action buttons, e.g., near Subtasks/Comments/Attachments controls).
- The right-rail metadata area where priority/assignee dropdowns render (where the new admin-only "Default email template" field goes).
- Which fields the modal already loads (need `defaultEmailTemplateId`, `attachments`, the project's linked client's `contactEmail` + `ccEmails`, and the current user's role).

- [ ] **Step 2: Extend the task fetch / props to include the new data**

Whichever server action or page loads the task data for the modal must add to its `select`:

```ts
defaultEmailTemplateId: true,
defaultEmailTemplate: { select: { id: true, name: true } },
column: {
  select: {
    name: true,
    project: {
      select: {
        id: true,
        clientLinks: {
          include: { client: { select: { id: true, name: true, contactEmail: true, ccEmails: true } } },
        },
      },
    },
  },
},
attachments: { select: { id: true, originalName: true, mimeType: true, size: true } },
```

For the current user's role: read from the session in the page that mounts `TaskModal`. Pass it down as `currentUserRole: 'ADMIN' | 'MANAGER' | 'MEMBER' | 'CLIENT'`.

> Implementer: the exact existing fetch path varies (board store hydration vs. page-server-component prop). Grep `task-modal` callers and pick the smallest shared expansion point. Don't duplicate fetches.

- [ ] **Step 3: Add the "Email client" button**

Inside `TaskModal`, near the existing action row (Comments / Attachments buttons), import:

```tsx
import { Mail } from 'lucide-react'
import { SendTaskEmailModal } from '@/components/task/send-task-email-modal/SendTaskEmailModal'
```

Add state:

```tsx
const [emailModalOpen, setEmailModalOpen] = useState(false)
```

Compute gating:

```tsx
const client = task.column.project.clientLinks[0]?.client ?? null
const canSendEmail =
  currentUserRole !== 'CLIENT' && !!client?.contactEmail
const buttonLabel = task.defaultEmailTemplateId ? 'Send completion email' : 'Email client'
const buttonDisabledReason = !client
  ? 'Link a client in project settings'
  : !client.contactEmail
  ? 'Set a contact email for this client'
  : null
```

Render the button (only when not CLIENT):

```tsx
{currentUserRole !== 'CLIENT' && (
  <Button
    variant="outline"
    size="sm"
    disabled={!canSendEmail}
    onClick={() => setEmailModalOpen(true)}
    title={buttonDisabledReason ?? undefined}
    className="gap-1.5"
  >
    <Mail className="h-4 w-4" />
    {buttonLabel}
  </Button>
)}
```

Mount the modal (only when client + email exist):

```tsx
{client && client.contactEmail && (
  <SendTaskEmailModal
    open={emailModalOpen}
    onOpenChange={setEmailModalOpen}
    taskId={task.id}
    clientName={client.name}
    contactEmail={client.contactEmail}
    defaultCcEmails={client.ccEmails ?? []}
    defaultTemplateId={task.defaultEmailTemplateId ?? null}
    attachments={task.attachments.map((a) => ({
      id: a.id,
      filename: a.originalName,
      mimeType: a.mimeType,
      size: a.size,
    }))}
  />
)}
```

- [ ] **Step 4: Add admin-only "Default email template" dropdown to right rail**

Above the right-rail (where priority/assignee sit), import:

```tsx
import { listEmailTemplates } from '@/actions/email-templates'
import { setTaskDefaultEmailTemplate } from '@/actions/tasks'
```

Add state for the templates list, loaded lazily:

```tsx
const [emailTemplates, setEmailTemplates] = useState<{ id: string; name: string }[] | null>(null)

useEffect(() => {
  if (currentUserRole !== 'ADMIN' && currentUserRole !== 'MANAGER') return
  if (emailTemplates !== null) return
  void listEmailTemplates({ onlyEnabled: false })
    .then((rows) => setEmailTemplates(rows.map((r) => ({ id: r.id, name: r.name }))))
    .catch(() => setEmailTemplates([]))
}, [currentUserRole, emailTemplates])
```

Render (only for ADMIN/MANAGER):

```tsx
{(currentUserRole === 'ADMIN' || currentUserRole === 'MANAGER') && emailTemplates && (
  <div className="space-y-1.5">
    <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">
      Default email template
    </Label>
    <Select
      value={task.defaultEmailTemplateId ?? '__none__'}
      onValueChange={async (v) => {
        const next = v === '__none__' ? null : v
        try {
          await setTaskDefaultEmailTemplate(task.id, next)
          toast.success(next ? 'Default template set' : 'Default template cleared')
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Update failed')
        }
      }}
    >
      <SelectTrigger>
        <SelectValue placeholder="None" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="__none__">None</SelectItem>
        {emailTemplates.map((t) => (
          <SelectItem key={t.id} value={t.id}>
            {t.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  </div>
)}
```

- [ ] **Step 5: Add `setTaskDefaultEmailTemplate` server action**

Append to `src/actions/tasks.ts`:

```ts
export async function setTaskDefaultEmailTemplate(
  taskId: string,
  templateId: string | null,
): Promise<void> {
  // Admin/Manager only — members can't pre-attach templates.
  const { userId } = await requireAdminOrManager()
  void userId

  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { column: { select: { project: { select: { id: true } } } } },
  })
  if (!task) throw new Error('Task not found')

  if (templateId) {
    const tpl = await prisma.emailTemplate.findUnique({ where: { id: templateId } })
    if (!tpl) throw new Error('Template not found')
  }

  await prisma.task.update({
    where: { id: taskId },
    data: { defaultEmailTemplateId: templateId },
  })
  revalidatePath(`/projects/${task.column.project.id}`)
}
```

If `requireAdminOrManager` isn't already imported in `tasks.ts`, add the import.

- [ ] **Step 6: Type-check**

```bash
npx tsc --noEmit
```

Expected: clean.

- [ ] **Step 7: Manual smoke test (golden path)**

```bash
npm run dev
```

As ADMIN:
- Visit a project with a linked client (with `contactEmail` set).
- Open any task card → confirm "Email client" button is visible.
- Confirm "Default email template" dropdown is visible in the right rail.
- Set a default template → button label changes to "Send completion email".
- Click the button → modal opens with the template preselected, subject + body substituted.
- Toggle preview → renders.
- Edit body → switch template via picker → confirm-dialog "Switching templates will replace your edits".
- Send → toast success → modal closes → task page revalidates.

As MEMBER:
- Open same task → confirm "Email client" button visible (no template preselected if no default).
- Confirm "Default email template" dropdown is hidden.
- Pick a template → send → toast success.

As CLIENT user (if available locally):
- Open a task on a project they have access to → "Email client" button hidden.

- [ ] **Step 8: Commit**

```bash
git add src/components/task/task-modal.tsx src/actions/tasks.ts
git commit -m "feat(email-templates): wire TaskModal — Email client button + admin default

$(cat <<'EOF'
Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 13: Update `RecentUpdatesPanel` to render TASK_EMAIL kind distinctly

**Files:**
- Modify: `src/components/project/project-ai-tab/RecentUpdatesPanel.tsx`
- Modify: whichever page/server-action populates `updates` (grep for `RecentUpdatesPanel`)

- [ ] **Step 1: Extend the `RecentUpdate` shape**

In `RecentUpdatesPanel.tsx`, change the interface:

```ts
interface RecentUpdate {
  id: string
  kind: 'BULK_PROGRESS' | 'TASK_EMAIL'
  subject: string
  bodyMarkdown: string
  recipientEmail: string
  status: 'SENT' | 'FAILED'
  errorMessage: string | null
  sentAt: Date | null
  createdAt: Date
  triggeredBy: { name: string | null; image: string | null } | null
  taskLinks: { category: string; taskTitle: string }[]
}
```

- [ ] **Step 2: Branch the row icon + summary line on `kind`**

Replace the per-row icon block:

```tsx
import { Send, ChevronRight, AlertCircle, Mail } from 'lucide-react'
```

```tsx
<div className="shrink-0 mt-0.5">
  {u.status === 'FAILED' ? (
    <AlertCircle className="h-4 w-4 text-rose-500" />
  ) : u.kind === 'TASK_EMAIL' ? (
    <Mail className="h-4 w-4 text-sky-500" />
  ) : (
    <Send className="h-4 w-4 text-emerald-500" />
  )}
</div>
```

Replace the summary line:

```tsx
<p className="text-[11px] text-muted-foreground mt-0.5">
  {u.sentAt
    ? formatDistanceToNow(u.sentAt, { addSuffix: true })
    : formatDistanceToNow(u.createdAt, { addSuffix: true })}{' '}
  · {u.triggeredBy?.name ?? 'Unknown'}
  {u.kind === 'TASK_EMAIL' && u.taskLinks[0]?.taskTitle
    ? ` · task: ${u.taskLinks[0].taskTitle}`
    : ` · ${u.taskLinks.length} task${u.taskLinks.length !== 1 ? 's' : ''} (${completedCount}✅ ${ongoingCount}🔧 ${issueCount}⚠️)`}
</p>
```

- [ ] **Step 3: Update the loader to select `kind` + `taskLinks.taskTitle`**

Find the call site that loads `recentUpdates` (most likely `getProjectAiTabData` in `src/actions/agents/project-invocation.ts`). Add `kind: true` to the select; ensure `taskLinks` selects both `category` and `taskTitle`:

```ts
prisma.clientUpdate.findMany({
  where: { projectId },
  orderBy: { createdAt: 'desc' },
  take: 10,
  include: {
    triggeredBy: { select: { name: true, image: true } },
    taskLinks: { select: { category: true, taskTitle: true } },
  },
  // If using select instead of include, add kind: true.
}),
```

If the existing query uses `include`, all scalar fields including the new `kind` come along automatically — no change needed.

- [ ] **Step 4: Type-check**

```bash
npx tsc --noEmit
```

Expected: clean.

- [ ] **Step 5: Manual smoke test**

```bash
npm run dev
```

- Send a task email (Task 12 flow) → open project → AI tab → "Recent Updates" panel shows the new row with the **mail icon** and **"task: <task title>"** suffix.
- Send a bulk client update → confirms the existing row still renders with the **send icon** and per-category counts.

- [ ] **Step 6: Commit**

```bash
git add src/components/project/project-ai-tab/RecentUpdatesPanel.tsx src/actions/agents/project-invocation.ts
git commit -m "feat(email-templates): render TASK_EMAIL kind in RecentUpdatesPanel

$(cat <<'EOF'
Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 14: End-to-end smoke + CLAUDE.md note

**Files:**
- Modify: `CLAUDE.md` (add a "Per-Task Email Templates" section near the existing "Send Client Update" docs)

- [ ] **Step 1: Walk the full flow once more**

```bash
npm run dev
```

As ADMIN:
1. `/templates?tab=email` → "New email template" → create one called "Blog post live" with subject `{{task_title}} is now live!` and body containing `{{client_first_name}}`, `{{task_title}}`, `{{task_url}}` — save.
2. Toggle disable → row shows Disabled badge. Re-enable.
3. Open a task in a project with a linked client → set the default template via right-rail dropdown.
4. Verify task card button label is "Send completion email".
5. Send → check the actual inbox at the client's contactEmail. Confirm subject + body substituted, agency chrome, link points to the task page.
6. Re-send within 30s → toast "Email sent" but the audit panel doesn't add a duplicate row (idempotency).

As MEMBER:
7. Open a task without a default → button reads "Email client" → pick a template → send.

Cleanup:
8. Disable a template → confirm member picker doesn't show it; admin list shows the Disabled badge.

- [ ] **Step 2: Type-check + lint full project**

```bash
npx tsc --noEmit
npm run lint
```

Expected: both clean.

- [ ] **Step 3: Run the full Jest suite**

```bash
npx jest
```

Expected: all green (existing tests still pass + new ones added in Tasks 2, 5, 6, 9).

- [ ] **Step 4: Document in `CLAUDE.md`**

Find the "Send Client Update" or "AI Agents Module" section in `CLAUDE.md`. Add a new sibling section:

```markdown
### Per-Task Email Templates
Lean per-task client-comms path, distinct from the AI-composed bulk "Send Client Update". Static markdown templates with `{{variable}}` substitution — no LLM in send path.

- **Schema**: `EmailTemplate` table (global library, admin-curated). `Task.defaultEmailTemplateId` (nullable FK) for per-task pre-attachment. `ClientUpdate.kind` (`BULK_PROGRESS` | `TASK_EMAIL`) discriminator + `emailTemplateId` reference — single audit log for both kinds of comms.
- **Variables**: `{{task_title}}`, `{{task_description}}`, `{{task_url}}`, `{{client_name}}`, `{{client_first_name}}`, `{{agency_name}}`. Pure string substitution in `src/lib/email-templates/substitute.ts`; unknown tokens are left as-is so authoring mistakes are visible. Single canonical substitution point at template-pick time (`resolveTaskEmailTemplate` server action).
- **Management**: `/templates` page is tabbed — existing Project Templates + new Email tab. Admin/manager only. Create at `/templates/email/new`; edit at `/templates/email/[id]/edit`. Editor includes live preview against synthetic data.
- **Trigger**: "Email client" button in `TaskModal` (hidden from CLIENT users). When a task has `defaultEmailTemplateId` set, the button reads "Send completion email" and the modal opens with that template preselected. Otherwise the picker opens to the top of the list.
- **Modal**: `SendTaskEmailModal` — template picker, editable subject + body (substituted), CC override (pre-fills with `Client.ccEmails`), "Send a copy to me" checkbox, attachment picker scoped to the source task's attachments (inline vs file mode), collapsible live preview via `/api/task-emails/preview`.
- **Send action**: `sendTaskEmail` in `src/actions/task-emails.ts`. 30s idempotency window keyed on `(taskId, kind=TASK_EMAIL, status=SENT)`. Failure persists a `ClientUpdate { status: FAILED, errorMessage }` row — same pattern as the bulk send.
- **Rendering**: new lean `TaskEmailTemplate.tsx` React Email component (no completed/ongoing/issues sections). Shares `AttachmentsBlock` via the new `src/lib/email-templates/_shared/` module.
- **Files**: `src/lib/email-templates/{substitute,task-email/task-email,_shared/attachments-block}.ts(x)`, `src/actions/{email-templates,task-emails}.ts`, `src/app/(dashboard)/templates/email/{new,[id]/edit}/page.tsx`, `src/app/api/{email-templates/preview-synthetic,task-emails/preview}/route.ts`, `src/components/{templates/email/{EmailTemplatesList,EmailTemplateEditor},templates/TemplatesTabs,task/send-task-email-modal/SendTaskEmailModal}.tsx`.
- **Audit feed**: appears in `RecentUpdatesPanel` alongside bulk updates. `TASK_EMAIL` rows render with a mail icon and a `task: <title>` suffix.
- **Out of scope (v1)**: auto-trigger on column move, per-column / per-project default templates, AI polish, scheduled sends, subtask/project/date variables, free-form recipients, template versioning, template categories.
```

- [ ] **Step 5: Commit**

```bash
git add CLAUDE.md
git commit -m "docs(claude-md): document Per-Task Email Templates module

$(cat <<'EOF'
Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Self-review (already done by the planner; here for the executor's awareness)

**Spec coverage**:
- §1 data model → Task 1
- Variable substitution → Task 2
- Shared attachments helper → Task 3
- TaskEmailTemplate React Email → Task 4
- CRUD server actions → Task 5
- resolve actions → Task 6
- Tabbed /templates page → Task 7
- Admin editor + preview → Task 8
- sendTaskEmail action → Task 9
- Live preview API → Task 10
- SendTaskEmailModal → Task 11
- TaskModal integration + admin default field → Task 12
- RecentUpdatesPanel update → Task 13
- E2E + docs → Task 14

**Type consistency**: `AttachmentMode` / `AttachmentRef` types defined once in `src/actions/task-emails.ts` and imported by the modal. `EmailTemplate` props (`name`, `description`, `subject`, `bodyMarkdown`, `enabled`) consistent across server actions, list, and editor.

**Placeholder-free**: every code step shows the actual code. Step 2 of Task 12 calls out the variability in fetch path and gives concrete guidance to grep for it — that's a deliberate seam, not a placeholder.

---

## Open caveats for the executor

- **`Client.contactName` field**: not used in any current code. The `resolveTaskEmailTemplate` action has a defensive `as` cast in case admins add the field later; if it's not in the schema today, the action just falls back to `parseFirstNameFromEmail(contactEmail)`. No migration needed for v1.
- **`ActivityType` enum**: if `TASK_EMAIL_SENT` isn't already in the schema, add it as part of Task 9's commit and regenerate the Prisma client.
- **`requireProjectMembership` for CLIENT users**: the existing helper already excludes CLIENT users from team-side actions. Verify by reading `src/lib/agents/auth.ts` before Task 9; if its behavior differs, the access control for `sendTaskEmail` needs adjustment.
- **Per-CLAUDE.md policy**: do not push to `origin/staging` or `origin/main` without explicit user approval. Local commits per task are fine.
