'use client'

import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { createClient, updateClient } from '@/actions/agents/clients'
import type { Client } from '@/types/agents'

function Field({
  label,
  required,
  hint,
  error,
  children,
}: {
  label: string
  required?: boolean
  hint?: string
  error?: string
  children: React.ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline gap-1.5">
        <label className="text-[11px] font-semibold text-muted-foreground uppercase tracking-[0.08em]">
          {label}{required && <span className="text-muted-foreground ml-0.5">*</span>}
        </label>
        {hint && <span className="text-[10px] text-muted-foreground">{hint}</span>}
      </div>
      {children}
      {error && <p className="text-[11px] text-rose-500 dark:text-rose-300">{error}</p>}
    </div>
  )
}

const schema = z.object({
  name: z.string().min(1, 'Name is required'),
  slug: z
    .string()
    .min(1, 'Slug is required')
    .regex(/^[a-z0-9-]+$/, 'Lowercase letters, numbers, and hyphens only'),
  slogan: z.string().optional(),
  websiteUrl: z.string().optional(),
  description: z.string().optional(),
  primaryColor: z.string().optional(),
  toneOfVoice: z.string().optional(),
  targetAudience: z.string().optional(),
  contactEmail: z
    .string()
    .email('Must be a valid email')
    .optional()
    .or(z.literal('')),
  ccEmailsRaw: z.string().optional(),
})

type FormData = z.infer<typeof schema>

interface Props {
  client?: Client
}

export function ClientForm({ client }: Props) {
  const router = useRouter()
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: client
      ? {
          name: client.name,
          slug: client.slug,
          slogan: client.slogan ?? '',
          websiteUrl: client.websiteUrl ?? '',
          description: client.description ?? '',
          primaryColor: client.primaryColor ?? '',
          toneOfVoice: client.toneOfVoice ?? '',
          targetAudience: client.targetAudience ?? '',
          contactEmail: client.contactEmail ?? '',
          ccEmailsRaw: (client.ccEmails ?? []).join(', '),
        }
      : {},
  })

  const onSubmit = async (data: FormData) => {
    // Parse comma-separated CC emails into array; drop blanks + dedupe.
    const ccEmails = (data.ccEmailsRaw ?? '')
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i)

    const payload = {
      name: data.name,
      slug: data.slug,
      slogan: data.slogan,
      websiteUrl: data.websiteUrl,
      description: data.description,
      primaryColor: data.primaryColor,
      toneOfVoice: data.toneOfVoice,
      targetAudience: data.targetAudience,
      contactEmail: data.contactEmail,
      ccEmails,
    }

    const result = client
      ? await updateClient(client.id, payload)
      : await createClient(payload)

    if ('error' in result) {
      toast.error(result.error)
      return
    }

    toast.success(client ? 'Client updated' : 'Client created')
    router.push(client ? `/agents/clients/${client.id}` : '/agents')
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="relative isolate overflow-hidden rounded-2xl ring-1 ring-border/70 dark:ring-foreground/[0.08] bg-gradient-to-b from-primary/[0.04] via-card to-card dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015] shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)] dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)] p-5 sm:p-6 space-y-6">
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
      <span aria-hidden className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-primary/[0.06] dark:bg-primary/[0.08] blur-3xl" />
      <div className="relative space-y-6">
      {/* Row 1: Name + Slug */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Name" required error={errors.name?.message}>
          <Input id="name" {...register('name')} className="" />
        </Field>
        <Field label="Slug" required error={errors.slug?.message} hint="Lowercase, numbers, hyphens only">
          <Input id="slug" {...register('slug')} placeholder="my-client" className="" />
        </Field>
      </div>

      {/* Row 2: Slogan + Website */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Slogan">
          <Input id="slogan" {...register('slogan')} className="" />
        </Field>
        <Field label="Website URL">
          <Input id="websiteUrl" type="url" {...register('websiteUrl')} placeholder="https://..." className="" />
        </Field>
      </div>

      {/* Description */}
      <Field label="Description">
        <Textarea id="description" {...register('description')} rows={3} className="resize-none" />
      </Field>

      {/* Row 3: Tone + Audience */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Tone of Voice">
          <Textarea
            id="toneOfVoice"
            {...register('toneOfVoice')}
            rows={3}
            placeholder="Describe the brand's communication style…"
            className="resize-none"
          />
        </Field>
        <Field label="Target Audience">
          <Textarea
            id="targetAudience"
            {...register('targetAudience')}
            rows={3}
            placeholder="Who is this brand trying to reach?"
            className="resize-none"
          />
        </Field>
      </div>

      {/* Primary Color */}
      <Field label="Primary Color">
        <div className="flex items-center gap-3">
          <Input
            id="primaryColor"
            {...register('primaryColor')}
            placeholder="#000000"
            className="w-36 font-mono text-sm"
          />
        </div>
      </Field>

      {/* Client-comms recipient — used by Send Client Update */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field
          label="Contact Email"
          hint="Recipient for client updates"
          error={errors.contactEmail?.message}
        >
          <Input
            id="contactEmail"
            type="email"
            {...register('contactEmail')}
            placeholder="client@example.com"
            className=""
          />
        </Field>
        <Field label="CC Emails" hint="Comma-separated, optional">
          <Input
            id="ccEmailsRaw"
            {...register('ccEmailsRaw')}
            placeholder="manager@client.com, owner@client.com"
            className=""
          />
        </Field>
      </div>

      <div className="pt-1">
        <Button type="submit" disabled={isSubmitting} className="rounded-lg gap-2">
          {isSubmitting ? 'Saving…' : client ? 'Update Client' : 'Create Client'}
        </Button>
      </div>
      </div>
    </form>
  )
}
