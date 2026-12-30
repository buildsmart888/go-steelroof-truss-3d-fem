import type { RunStage } from './runFlow';
import { runJob, type AnalysisJobs, type JobKind, type JobReply, type JobRequest } from './analysis';

type Pending = { req: JobRequest; onStage?: (s: RunStage) => void; resolve: (v: unknown) => void; reject: (e: unknown) => void };
/** The part of Worker used here, so tests can pass a stand-in */
export type WorkerLike = Pick<Worker, 'postMessage' | 'terminate'> & {
  onmessage: ((e: MessageEvent<JobReply>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
};

/**
 * Runs analysis jobs in a background worker so the page stays responsive. If the worker cannot start or crashes,
 * the same jobs run on the page itself: slower, never missing.
 */
export function createAnalysisClient(makeWorker: () => WorkerLike) {
  const pending = new Map<number, Pending>();
  let worker: WorkerLike | null = null;
  let broken = false;
  let seq = 0;

  const runHere = ({ req, onStage, resolve, reject }: Pending) => {
    setTimeout(() => {
      try {
        resolve(runJob(req.kind, req.inp as never, onStage));
      } catch (err) {
        reject(err);
      }
    }, 0);
  };
  const giveUp = () => {
    broken = true;
    worker?.terminate();
    worker = null;
    const jobs = [...pending.values()];
    pending.clear();
    jobs.forEach(runHere);
  };
  const start = (): WorkerLike | null => {
    if (worker || broken) return worker;
    try {
      worker = makeWorker();
      worker.onmessage = ({ data }) => {
        const job = pending.get(data.id);
        if (!job) return;
        if ('stage' in data) return job.onStage?.(data.stage);
        pending.delete(data.id);
        if (data.ok) job.resolve(data.value);
        else job.reject(new Error(data.error));
      };
      worker.onerror = giveUp;
    } catch {
      broken = true;
    }
    return worker;
  };

  return function run<K extends JobKind>(
    kind: K,
    inp: Parameters<AnalysisJobs[K]>[0],
    onStage?: (s: RunStage) => void
  ): Promise<ReturnType<AnalysisJobs[K]>> {
    return new Promise((resolve, reject) => {
      const job: Pending = { req: { id: ++seq, kind, inp }, onStage, resolve: resolve as (v: unknown) => void, reject };
      const w = start();
      if (!w) {
        runHere(job);
        return;
      }
      pending.set(job.req.id, job);
      try {
        w.postMessage(job.req);
      } catch {
        giveUp();
      }
    });
  };
}

export const runInBackground = createAnalysisClient(
  () => new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' }) as WorkerLike
);
