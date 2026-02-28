import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { writeFile, mkdir, unlink } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import prisma from "@/lib/prisma";
import sharp from "sharp";

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: "File size exceeds 5 MB limit" }, { status: 400 });
    }
    if (!ALLOWED_TYPES.includes(file.type)) {
      return NextResponse.json(
        { error: "Only JPEG, PNG, GIF, or WebP images are allowed" },
        { status: 400 }
      );
    }

    const uploadsDir = path.join(process.cwd(), "uploads");
    if (!existsSync(uploadsDir)) {
      await mkdir(uploadsDir, { recursive: true });
    }

    // Delete old local avatar file to avoid orphaned files
    const currentUser = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { image: true },
    });
    if (currentUser?.image) {
      const oldFilename = currentUser.image.replace("/api/files/", "");
      if (oldFilename.startsWith("avatar-")) {
        const oldPath = path.join(uploadsDir, oldFilename);
        if (existsSync(oldPath)) {
          await unlink(oldPath).catch(() => { /* ignore */ });
        }
      }
    }

    // Resize to 256×256 square crop and save as JPEG for consistent quality
    const rawBuffer = Buffer.from(await file.arrayBuffer());
    const processedBuffer = await sharp(rawBuffer)
      .resize(256, 256, { fit: "cover", position: "centre" })
      .jpeg({ quality: 90 })
      .toBuffer();

    const filename = `avatar-${randomUUID()}.jpg`;
    await writeFile(path.join(uploadsDir, filename), processedBuffer);

    const imageUrl = `/api/files/${filename}`;

    await prisma.user.update({
      where: { id: session.user.id },
      data: { image: imageUrl },
    });

    return NextResponse.json({ success: true, imageUrl });
  } catch (error) {
    console.error("Error uploading avatar:", error);
    return NextResponse.json({ error: "Failed to upload avatar" }, { status: 500 });
  }
}
