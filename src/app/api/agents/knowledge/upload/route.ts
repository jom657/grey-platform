import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { writeFile, mkdir } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import prisma from '@/lib/prisma'
import { createDocument } from '@/actions/agents/knowledge'

const MAX_FILE_SIZE = 50 * 1024 * 1024 // 50 MB
const ALLOWED_TYPES: Record<string, 'PDF' | 'DOCX' | 'XLSX' | 'TXT'> = {
  'application/pdf': 'PDF',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
  'application/msword': 'DOCX',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
  'application/vnd.ms-excel': 'XLSX',
  'text/plain': 'TXT',
  'text/csv': 'TXT',
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  })
  if (user?.role !== 'ADMIN' && user?.role !== 'MANAGER') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const formData = await req.formData()
  const file = formData.get('file') as File | null
  const clientId = formData.get('clientId') as string | null
  const title = formData.get('title') as string | null

  if (!file || !clientId) {
    return NextResponse.json({ error: 'file and clientId are required' }, { status: 400 })
  }

  if (file.size > MAX_FILE_SIZE) {
    return NextResponse.json({ error: 'File exceeds 50 MB limit' }, { status: 400 })
  }

  const sourceType = ALLOWED_TYPES[file.type]
  if (!sourceType) {
    return NextResponse.json(
      { error: `Unsupported file type: ${file.type}` },
      { status: 400 }
    )
  }

  // Save file to disk
  const uploadDir = path.join(process.cwd(), 'uploads', 'knowledge')
  if (!existsSync(uploadDir)) await mkdir(uploadDir, { recursive: true })

  const ext = path.extname(file.name)
  const filename = `${randomUUID()}${ext}`
  const filePath = path.join(uploadDir, filename)
  const buffer = Buffer.from(await file.arrayBuffer())
  await writeFile(filePath, buffer)

  const result = await createDocument({
    clientId,
    sourceType,
    sourceRef: file.name,
    title: title || file.name,
    originalFilePath: filePath,
    mimeType: file.type,
    sizeBytes: file.size,
  })

  return NextResponse.json(result)
}
