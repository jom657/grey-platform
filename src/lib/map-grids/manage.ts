import { z } from "zod";
import { GRID_SIZES, MAX_GRIDS_PER_CLIENT, MAX_KEYWORDS, RADIUS_MAX_MILES, RADIUS_MIN_MILES } from "./constants";

/**
 * The write side shared by the team and portal actions. `db` is `prisma` or `tenantDb(agencyId)`;
 * both are typed by the few delegate calls used here. Callers have already checked access and
 * the feature switch.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export type MapGridDb = {
  mapGrid: {
    count(args: any): Promise<unknown>;
    findFirst(args: any): Promise<any>;
    create(args: any): Promise<unknown>;
    update(args: any): Promise<unknown>;
    delete(args: any): Promise<unknown>;
  };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

export type ManageResult = { ok: true; gridId: string } | { ok: false; error: string };
export type SimpleResult = { ok: true } | { ok: false; error: string };

const optionalId = z
  .string()
  .nullable()
  .transform((v) => (v && v.trim() ? v.trim() : null));

export const mapGridInputSchema = z.object({
  label: z.string().trim().min(1, "Give the grid a label").max(80),
  businessName: z.string().trim().min(1, "Pick the business to track").max(200),
  address: z
    .string()
    .nullable()
    .transform((v) => (v && v.trim() ? v.trim() : null)),
  placeId: optionalId,
  cid: optionalId,
  centerLat: z.number().min(-90).max(90),
  centerLng: z.number().min(-180).max(180),
  gridSize: z.union([z.literal(GRID_SIZES[0]), z.literal(GRID_SIZES[1]), z.literal(GRID_SIZES[2])]),
  radiusMiles: z.number().min(RADIUS_MIN_MILES).max(RADIUS_MAX_MILES),
  keywords: z
    .array(z.string().trim().min(1).max(80, "Keywords can be up to 80 characters"))
    .transform((list) => {
      const seen = new Set<string>();
      return list.filter((k) => {
        const key = k.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    })
    .pipe(z.array(z.string()).min(1, "Add at least one keyword").max(MAX_KEYWORDS, `Use up to ${MAX_KEYWORDS} keywords`)),
});

export const locateInputSchema = z
  .object({
    placeId: z.string().max(200).optional(),
    query: z.string().trim().min(3, "Type the business name and city").max(200).optional(),
  })
  .refine((v) => !!(v.placeId?.trim() || v.query), { message: "Type the business name and city" });

export type MapGridInput = z.infer<typeof mapGridInputSchema>;

const NOT_FOUND = "Grid not found";

export async function saveMapGrid(
  db: MapGridDb,
  clientAccountId: string,
  input: MapGridInput,
  userId: string,
  gridId?: string,
): Promise<ManageResult> {
  const parsed = mapGridInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid grid" };
  const data = parsed.data;

  if (gridId) {
    const existing = await db.mapGrid.findFirst({
      where: { id: gridId, clientAccountId },
      select: { id: true, active: true, centerLat: true, centerLng: true, gridSize: true, radiusMiles: true, geometryVersion: true },
    });
    if (!existing) return { ok: false, error: NOT_FOUND };
    const geometryChanged =
      existing.centerLat !== data.centerLat ||
      existing.centerLng !== data.centerLng ||
      existing.gridSize !== data.gridSize ||
      existing.radiusMiles !== data.radiusMiles;
    await db.mapGrid.update({
      where: { id: gridId },
      data: {
        ...data,
        // Editing wakes a paused grid, and a new centre, size or radius needs a fresh scan: either
        // clears the schedule, so the next daily sweep scans it (instead of waiting up to 30 days).
        active: true,
        ...(existing.active && !geometryChanged ? {} : { nextRunAt: null }),
        ...(geometryChanged ? { geometryVersion: existing.geometryVersion + 1 } : {}),
      },
    });
    return { ok: true, gridId };
  }

  const count = Number(await db.mapGrid.count({ where: { clientAccountId } }));
  if (count >= MAX_GRIDS_PER_CLIENT) {
    return { ok: false, error: `A client can have up to ${MAX_GRIDS_PER_CLIENT} map grids` };
  }
  const created = (await db.mapGrid.create({
    data: { ...data, clientAccountId, createdById: userId, active: true },
    select: { id: true },
  })) as { id: string };
  return { ok: true, gridId: created.id };
}

export async function setMapGridActive(
  db: MapGridDb,
  clientAccountId: string,
  gridId: string,
  active: boolean,
): Promise<SimpleResult> {
  const grid = await db.mapGrid.findFirst({ where: { id: gridId, clientAccountId }, select: { id: true } });
  if (!grid) return { ok: false, error: NOT_FOUND };
  // Resuming clears the schedule so the next monthly sweep picks the grid up.
  await db.mapGrid.update({ where: { id: gridId }, data: active ? { active: true, nextRunAt: null } : { active: false } });
  return { ok: true };
}

export async function deleteMapGrid(db: MapGridDb, clientAccountId: string, gridId: string): Promise<SimpleResult> {
  const grid = await db.mapGrid.findFirst({ where: { id: gridId, clientAccountId }, select: { id: true } });
  if (!grid) return { ok: false, error: NOT_FOUND };
  await db.mapGrid.delete({ where: { id: gridId } });
  return { ok: true };
}
