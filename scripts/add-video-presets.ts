/**
 * Add seed video presets that a live database doesn't have yet. ensureSeedPresets
 * only fills an empty table, so presets added to SEED_PRESETS later need this.
 * Idempotent: matches by name and never touches existing presets. A preset an
 * admin deleted comes back only if this script is run again.
 *
 * Usage: npx tsx scripts/add-video-presets.ts "Blog → Q&A short"
 *        npx tsx scripts/add-video-presets.ts --update "Blog → Q&A short"
 *        (--update rewrites an existing preset's instructions from SEED_PRESETS)
 */
import 'dotenv/config'
import prisma from '@/lib/prisma'
import { SEED_PRESETS } from '@/lib/video-editor/presets'

async function main() {
  const args = process.argv.slice(2)
  const update = args.includes('--update')
  const names = args.filter((a) => a !== '--update')
  if (!names.length) throw new Error('Name at least one preset from SEED_PRESETS')
  for (const name of names) {
    const seed = SEED_PRESETS.find((p) => p.name === name)
    if (!seed) throw new Error(`No seed preset named "${name}"`)
    const existing = await prisma.videoPreset.findFirst({ where: { name } })
    if (existing) {
      if (update) {
        await prisma.videoPreset.update({ where: { id: existing.id }, data: { instructions: seed.instructions } })
        console.log(`updated instructions: ${name}`)
      } else console.log(`exists: ${name}`)
      continue
    }
    const last = await prisma.videoPreset.aggregate({ _max: { position: true } })
    await prisma.videoPreset.create({
      data: {
        name: seed.name,
        workflow: seed.workflow,
        aspectRatio: seed.aspectRatio,
        targetSeconds: seed.targetSeconds,
        captionStyle: seed.captionStyle ?? null,
        music: seed.music,
        instructions: seed.instructions,
        position: (last._max.position ?? -1) + 1,
      },
    })
    console.log(`added: ${name}`)
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
