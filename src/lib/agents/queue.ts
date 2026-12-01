import { Queue } from 'bullmq'
import IORedis from 'ioredis'

let connection: IORedis | null = null

export function getRedisConnection(): IORedis {
  if (!connection) {
    if (process.env.NODE_ENV === 'production' && !process.env.REDIS_URL?.trim()) {
      console.error('[redis] REDIS_URL is not set in production: queues are unavailable and inline fallbacks are active (health reports 503)')
    }
    connection = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      maxRetriesPerRequest: null,
      // Don't retry forever in dev — fail fast so the fallback kicks in
      retryStrategy: (times) => (times > 2 ? null : Math.min(times * 200, 1000)),
      enableOfflineQueue: false,
      lazyConnect: true,
    })

    connection.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND') {
        // Redis not available — workers will fall back to sync execution, suppress noise
      } else {
        console.error('[redis] unexpected error:', err.message)
      }
    })
  }
  return connection
}

export const docIngestionQueue = new Queue('doc-ingestion', {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 5000 } },
})

export const skillRunQueue = new Queue('skill-run', {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 1 },
})

export const memoryQueue = new Queue('memory', {
  connection: getRedisConnection(),
  defaultJobOptions: { attempts: 2 },
})
