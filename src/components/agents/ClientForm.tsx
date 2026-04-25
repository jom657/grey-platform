'use client'

import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { createClient, updateClient } from '@/actions/agents/clients'
import type { Client } from '@/types/agents'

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
        }
      : {},
  })

  const onSubmit = async (data: FormData) => {
    const result = client
      ? await updateClient(client.id, data)
      : await createClient(data)

    if ('error' in result) {
      toast.error(result.error)
      return
    }

    toast.success(client ? 'Client updated' : 'Client created')
    router.push(client ? `/agents/clients/${client.id}` : '/agents')
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 max-w-2xl">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <Label htmlFor="name">Name *</Label>
          <Input id="name" {...register('name')} />
          {errors.name && (
            <p className="text-xs text-destructive">{errors.name.message}</p>
          )}
        </div>
        <div className="space-y-1">
          <Label htmlFor="slug">Slug *</Label>
          <Input id="slug" {...register('slug')} placeholder="my-client" />
          {errors.slug && (
            <p className="text-xs text-destructive">{errors.slug.message}</p>
          )}
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="slogan">Slogan</Label>
        <Input id="slogan" {...register('slogan')} />
      </div>

      <div className="space-y-1">
        <Label htmlFor="websiteUrl">Website URL</Label>
        <Input id="websiteUrl" type="url" {...register('websiteUrl')} />
      </div>

      <div className="space-y-1">
        <Label htmlFor="description">Description</Label>
        <Textarea id="description" {...register('description')} rows={3} />
      </div>

      <div className="space-y-1">
        <Label htmlFor="primaryColor">Primary Color</Label>
        <Input
          id="primaryColor"
          {...register('primaryColor')}
          placeholder="#000000"
          className="w-32"
        />
      </div>

      <div className="space-y-1">
        <Label htmlFor="toneOfVoice">Tone of Voice</Label>
        <Textarea
          id="toneOfVoice"
          {...register('toneOfVoice')}
          rows={3}
          placeholder="Describe the brand's communication style..."
        />
      </div>

      <div className="space-y-1">
        <Label htmlFor="targetAudience">Target Audience</Label>
        <Textarea
          id="targetAudience"
          {...register('targetAudience')}
          rows={3}
          placeholder="Who is this brand trying to reach?"
        />
      </div>

      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? 'Saving...' : client ? 'Update Client' : 'Create Client'}
      </Button>
    </form>
  )
}
