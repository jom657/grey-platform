import { Queue } from 'bullmq'
import IORedis from 'ioredis'

let connection: IORedis | null = null

export function getRedisConnection(): IORedis {
  if (!connection) {
    connection = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      maxRetriesPerRequest: null,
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
