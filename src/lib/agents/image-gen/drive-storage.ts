import { google, type drive_v3 } from 'googleapis'
import { Readable } from 'stream'
import prisma from '@/lib/prisma'
import { assertOutboundAllowed } from "@/lib/platform/outbound";

// Drive storage for AI-generated images. Auto-creates a per-project
// subfolder under a DISTINCT parent from the existing task-attachments
// root so visual-asset libraries stay separate.
//
// Folder resolution priority:
//   1. SystemSettings.aiImagesDriveParentFolderId (admin-set in UI)
//   2. process.env.GOOGLE_DRIVE_AI_IMAGES_PARENT_FOLDER_ID (env fallback)
//   3. Drive root ("root")
//
// On first generation for a project, we create "<ProjectName>" inside that
// parent and persist its id to Project.aiImagesDriveFolderId. Every
// subsequent image for that project lands in the same folder.

function getDriveClient(): drive_v3.Drive | null {
  if (
    !process.env.GMAIL_CLIENT_ID ||
    !process.env.GMAIL_CLIENT_SECRET ||
    !process.env.GMAIL_REFRESH_TOKEN
  ) {
    return null
  }
  const oauth2 = new google.auth.OAuth2(
    process.env.GMAIL_CLIENT_ID,
    process.env.GMAIL_CLIENT_SECRET,
  )
  oauth2.setCredentials({ refresh_token: process.env.GMAIL_REFRESH_TOKEN })
  return google.drive({ version: 'v3', auth: oauth2 })
}

async function resolveAiImagesParentFolderId(): Promise<string> {
  const settings = await prisma.systemSettings.findUnique({
    where: { id: 'singleton' },
    select: { aiImagesDriveParentFolderId: true },
  })
  if (settings?.aiImagesDriveParentFolderId) {
    return settings.aiImagesDriveParentFolderId
  }
  if (process.env.GOOGLE_DRIVE_AI_IMAGES_PARENT_FOLDER_ID) {
    return process.env.GOOGLE_DRIVE_AI_IMAGES_PARENT_FOLDER_ID
  }
  return 'root'
}

async function findChildFolder(
  drive: drive_v3.Drive,
  parentId: string,
  name: string,
): Promise<string | null> {
  // Escape single quotes for the Drive q-string DSL.
  const escName = name.replace(/'/g, "\\'")
  const res = await drive.files.list({
    q: `'${parentId}' in parents and name = '${escName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
    fields: 'files(id, name)',
    pageSize: 1,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  })
  return res.data.files?.[0]?.id ?? null
}

async function createFolder(
  drive: drive_v3.Drive,
  parentId: string,
  name: string,
): Promise<string> {
  const res = await drive.files.create({
    requestBody: {
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    },
    fields: 'id',
    supportsAllDrives: true,
  })
  if (!res.data.id) throw new Error('Drive folder create returned no id')
  return res.data.id
}

// Returns the Drive folder id where this project's AI images should live.
// Creates the folder on first call and caches the id on Project.
export async function ensureProjectAiImagesFolder(projectId: string): Promise<{
  folderId: string
  projectName: string
}> {
  assertOutboundAllowed('drive', projectId)
  const drive = getDriveClient()
  if (!drive) {
    throw new Error(
      'Google Drive is not configured. Set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN.',
    )
  }
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, name: true, aiImagesDriveFolderId: true },
  })
  if (!project) throw new Error('Project not found')

  if (project.aiImagesDriveFolderId) {
    // Sanity-check the cached id is still reachable. Cheap — single get.
    try {
      await drive.files.get({
        fileId: project.aiImagesDriveFolderId,
        fields: 'id',
        supportsAllDrives: true,
      })
      return { folderId: project.aiImagesDriveFolderId, projectName: project.name }
    } catch {
      // Folder was deleted or moved — fall through to recreate.
    }
  }

  const parentId = await resolveAiImagesParentFolderId()
  // Prefer existing folder by name to avoid duplicates if the user has
  // manually created one or this is a recovery after the cached id broke.
  const existing = await findChildFolder(drive, parentId, project.name)
  const folderId = existing ?? (await createFolder(drive, parentId, project.name))

  await prisma.project.update({
    where: { id: projectId },
    data: { aiImagesDriveFolderId: folderId },
  })

  return { folderId, projectName: project.name }
}

// Sets file-level permission to "anyone with the link can view" so the
// returned URL renders inline in the chat <img>. Errors are swallowed —
// worst case the chat falls back to the webViewLink which requires sign-in.
async function makeAnyoneViewable(drive: drive_v3.Drive, fileId: string) {
  try {
    await drive.permissions.create({
      fileId,
      requestBody: { type: 'anyone', role: 'reader' },
      supportsAllDrives: true,
    })
  } catch (err) {
    console.warn('[image-gen] failed to set Drive anyone-link permission:', err)
  }
}

export interface DriveImageUpload {
  fileId: string
  // Direct image URL that the markdown renderer can embed as <img>.
  // Uses Drive's content endpoint — works once the file is anyone-viewable.
  directUrl: string
  // Browser-friendly link if the user wants to open in Drive.
  webViewLink: string
}

export async function uploadGeneratedImageToDrive(opts: {
  projectId: string
  bytes: Buffer
  mimeType: string
  filename: string
}): Promise<DriveImageUpload> {
  assertOutboundAllowed('drive', opts.projectId)
  const drive = getDriveClient()
  if (!drive) throw new Error('Google Drive is not configured')

  const { folderId } = await ensureProjectAiImagesFolder(opts.projectId)

  const stream = new Readable()
  stream.push(opts.bytes)
  stream.push(null)

  const res = await drive.files.create({
    requestBody: { name: opts.filename, parents: [folderId] },
    media: { mimeType: opts.mimeType, body: stream },
    fields: 'id, webViewLink',
    supportsAllDrives: true,
  })
  const fileId = res.data.id
  if (!fileId) throw new Error('Drive upload returned no file id')

  await makeAnyoneViewable(drive, fileId)

  // `uc?export=view&id=...` is Drive's direct-content URL pattern that
  // renders inline as an image when the file is anyone-viewable.
  return {
    fileId,
    directUrl: `https://drive.google.com/uc?export=view&id=${fileId}`,
    webViewLink: res.data.webViewLink ?? `https://drive.google.com/file/d/${fileId}/view`,
  }
}
