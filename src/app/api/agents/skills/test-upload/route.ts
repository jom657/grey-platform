import { NextRequest, NextResponse } from 'next/server'
import { writeFile, mkdir } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'

const MAX_FILE_SIZE = 50 * 1024 * 1024 // 50 MB

// Lightweight upload for the skill Test Run panel — saves the file to a
// throwaway folder and returns { path, mimeType } that the test runner can
// pass into the skill input. Files persist on disk so the executor can read
// them; a periodic cleanup job (not yet built) can sweep this folder.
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
  if (!file) {
    return NextResponse.json({ error: 'file is required' }, { status: 400 })
  }
  if (file.size > MAX_FILE_SIZE) {
    return NextResponse.json({ error: 'File exceeds 50 MB limit' }, { status: 400 })
  }

  const uploadDir = path.join(process.cwd(), 'uploads', 'skill-test')
  if (!existsSync(uploadDir)) await mkdir(uploadDir, { recursive: true })

  const ext = path.extname(file.name) || ''
  const filename = `${randomUUID()}${ext}`
  const filePath = path.join(uploadDir, filename)
  const buffer = Buffer.from(await file.arrayBuffer())
  await writeFile(filePath, buffer)

  return NextResponse.json({
    path: filePath,
    mimeType: file.type || 'application/octet-stream',
    originalName: file.name,
    sizeBytes: file.size,
  })
}
