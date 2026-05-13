import { Pool, type QueryResultRow } from "pg";

const globalForMagnet = globalThis as unknown as {
  magnetPool: Pool | undefined;
};

function createPool(): Pool {
  const connectionString = process.env.MAGNET_DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "MAGNET_DATABASE_URL is not set — analytics features are disabled."
    );
  }
  return new Pool({ connectionString, max: 5, idleTimeoutMillis: 30_000 });
}

function getPool(): Pool {
  if (!globalForMagnet.magnetPool) {
    globalForMagnet.magnetPool = createPool();
  }
  return globalForMagnet.magnetPool;
}

export async function magnetQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: ReadonlyArray<unknown> = []
): Promise<T[]> {
  const pool = getPool();
  const result = await pool.query<T>(text, params as unknown[]);
  return result.rows;
}

export function isMagnetConfigured(): boolean {
  return !!process.env.MAGNET_DATABASE_URL;
}
