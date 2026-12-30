import { runJob, type JobReply, type JobRequest } from './analysis';

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<JobRequest>) => void) | null;
  postMessage: (reply: JobReply) => void;
};

scope.onmessage = ({ data }) => {
  try {
    scope.postMessage({ id: data.id, ok: true, value: runJob(data.kind, data.inp as never, (stage) => scope.postMessage({ id: data.id, stage })) });
  } catch (err) {
    scope.postMessage({ id: data.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
