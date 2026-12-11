import { readFileSync } from "fs";
import type { PoolConfig } from "pg";

const DEFAULT_POOL_MAX = 10;

type Env = Partial<Record<string, string | undefined>>;

/**
 * node-postgres pool settings for the app (scalability design §3.6; budget in
 * the operations design §5.3).
 *
 * TLS: when PGSSLROOTCERT is set, the server certificate must chain to that CA
 * and match the host name in DATABASE_URL (node-postgres sets the TLS
 * servername from the host and Node checks it whenever rejectUnauthorized is
 * true), i.e. `sslmode=verify-full`. Unset: no override, so local development
 * and the SSH tunnel keep working exactly as before.
 */
export function buildPoolConfig(env: Env = process.env): PoolConfig {
  const parsedMax = Number.parseInt(env.DB_POOL_MAX ?? "", 10);
  const config: PoolConfig = {
    connectionString: env.DATABASE_URL,
    max: Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : DEFAULT_POOL_MAX,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    // TCP keepalive so the server notices connections from a container that died
    // (a redeploy) instead of keeping them, and their slots, for hours.
    keepAlive: true,
  };

  const caPath = env.PGSSLROOTCERT?.trim();
  if (caPath) {
    let ca: string;
    try {
      ca = readFileSync(caPath, "utf8");
    } catch (err) {
      throw new Error(`PGSSLROOTCERT is set but the CA file can't be read (${caPath}): ${(err as Error).message}`);
    }
    config.ssl = { ca, rejectUnauthorized: true };
    // node-postgres lets TLS params in the connection string override `ssl`
    // (`?sslmode=verify-full` becomes `ssl: {}`, dropping the CA), so they
    // are removed here: with a CA configured, this object is the TLS policy.
    config.connectionString = stripSslParams(env.DATABASE_URL);
  }
  return config;
}

const SSL_PARAMS = new Set(["ssl", "sslmode", "sslrootcert", "sslcert", "sslkey", "uselibpqcompat"]);

function stripSslParams(url: string | undefined): string | undefined {
  if (!url) return url;
  const q = url.indexOf("?");
  if (q === -1) return url;
  const kept = url
    .slice(q + 1)
    .split("&")
    .filter((pair) => pair && !SSL_PARAMS.has(paramName(pair)));
  return kept.length ? `${url.slice(0, q)}?${kept.join("&")}` : url.slice(0, q);
}

function paramName(pair: string): string {
  const raw = pair.split("=")[0];
  try {
    return decodeURIComponent(raw).toLowerCase();
  } catch {
    return raw.toLowerCase(); // malformed % escape: not an ssl param, keep the pair as-is
  }
}
