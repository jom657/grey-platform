import { Pool, type QueryResult, type QueryResultRow } from "pg";
import { assertOutboundAllowed } from "@/lib/platform/outbound";

const globalForMagnet = globalThis as unknown as {
  magnetReadPool: Pool | undefined;
  magnetWritePool: Pool | undefined;
};

function createPool(connectionString: string): Pool {
  return new Pool({ connectionString, max: 5, idleTimeoutMillis: 30_000 });
}

function getReadPool(): Pool {
  const url = process.env.MAGNET_DATABASE_URL;
  if (!url) {
    throw new Error(
      "MAGNET_DATABASE_URL is not set — analytics features are disabled."
    );
  }
  if (!globalForMagnet.magnetReadPool) {
    globalForMagnet.magnetReadPool = createPool(url);
  }
  return globalForMagnet.magnetReadPool;
}

function getWritePool(): Pool {
  // Prefer a dedicated write URL; fall back to the main URL so a single
  // upgraded user works without extra config.
  const writeUrl = process.env.MAGNET_DATABASE_URL_WRITE;
  const readUrl = process.env.MAGNET_DATABASE_URL;
  if (!writeUrl && !readUrl) {
    throw new Error(
      "MAGNET_DATABASE_URL(_WRITE) is not set — analytics admin writes are disabled."
    );
  }
  // If no dedicated write URL, or it matches the read URL, reuse the read pool.
  if (!writeUrl || writeUrl === readUrl) {
    return getReadPool();
  }
  if (!globalForMagnet.magnetWritePool) {
    globalForMagnet.magnetWritePool = createPool(writeUrl);
  }
  return globalForMagnet.magnetWritePool;
}

export async function magnetQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: ReadonlyArray<unknown> = []
): Promise<T[]> {
  const result = await getReadPool().query<T>(text, params as unknown[]);
  return result.rows;
}

export async function magnetExecute<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: ReadonlyArray<unknown> = []
): Promise<QueryResult<T>> {
  // The magnet DB is the live one MagnetOS also uses: writes only in live.
  assertOutboundAllowed("magnet", "");
  return getWritePool().query<T>(text, params as unknown[]);
}

export function isMagnetConfigured(): boolean {
  return !!process.env.MAGNET_DATABASE_URL;
}
