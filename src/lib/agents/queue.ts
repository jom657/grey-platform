import { Queue } from 'bullmq'
import type IORedis from 'ioredis'
import { createRedisConnection } from '@/lib/platform/redis-options'

let connection: IORedis | null = null
let workerConnection: IORedis | null = null

function redisUrl(): string {
  if (process.env.NODE_ENV === 'production' && !process.env.REDIS_URL?.trim()) {
    console.error('[redis] REDIS_URL is not set in production: queues are unavailable and inline fallbacks are active (health reports 503)')
  }
  return process.env.REDIS_URL ?? 'redis://localhost:6379'
}

/**
 * Producer connection: queues, rate limits, health. Reconnects forever with a
 * capped backoff (final review I-1), but commands fail fast while Redis is down
 * (offline queue off), so an enqueue from a request never hangs (O2 ruling).
 */
export function getRedisConnection(): IORedis {
  if (!connection) connection = createRedisConnection('producer', redisUrl())
  return connection
}

/**
 * Worker connection: every BullMQ Worker. maxRetriesPerRequest null and the
 * offline queue on, so a worker waits out a Redis outage and resumes by itself.
 */
export function getWorkerRedisConnection(): IORedis {
  if (!workerConnection) workerConnection = createRedisConnection('worker', redisUrl())
  return workerConnection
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
