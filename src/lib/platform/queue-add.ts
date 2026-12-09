// One bounded Queue.add for producers called from a request.
//
// BullMQ's Queue.add on the shared producer connection waits for the connection
// to be `ready` (or `end`) while it is `connecting` / `reconnecting`. The
// producer reconnects forever (src/lib/platform/redis-options.ts), so `end`
// never comes and a plain `await queue.add(...)` hangs for as long as Redis is
// down. Racing it against a timer lets the caller take its fallback (inline in
// development, a FAILED row in production). The connection status alone can't
// decide it (a `ready` connection can drop mid-add), so the race is the rule.
//
// A late add that lands after the timeout is harmless for idempotent jobs: give
// them a jobId and make the job's claim conditional (e.g. QUEUED -> RUNNING).

export const QUEUE_ADD_TIMEOUT_MS = 4000;

export class QueueAddTimeoutError extends Error {
  constructor(queueName: string, ms: number) {
    super(`${queueName}: enqueue timed out after ${ms} ms (Redis unavailable)`);
    this.name = "QueueAddTimeoutError";
  }
}

type AddableQueue<D, O, J> = { name: string; add: (name: string, data: D, opts?: O) => Promise<J> };

/** queue.add, rejected with QueueAddTimeoutError after `ms` if it hasn't settled. Never leaves a timer behind. */
export function addWithTimeout<D, O, J>(
  queue: AddableQueue<D, O, J>,
  name: string,
  data: D,
  opts?: O,
  ms: number = QUEUE_ADD_TIMEOUT_MS,
): Promise<J> {
  return new Promise<J>((resolve, reject) => {
    const timer = setTimeout(() => reject(new QueueAddTimeoutError(queue.name, ms)), ms);
    let added: Promise<J>;
    try {
      added = opts === undefined ? queue.add(name, data) : queue.add(name, data, opts);
    } catch (err) {
      clearTimeout(timer);
      reject(err);
      return;
    }
    added.then(
      (job) => {
        clearTimeout(timer);
        resolve(job);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}
