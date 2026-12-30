import { useCallback, useRef, useState } from 'react';
import { enterStage, failFlow, finishFlow, startFlow, type RunFlow, type RunKind, type RunStage, type RunSummary } from '../engine/runFlow';

/** A stage stays on screen this long even when the computer needs less, so the order can be followed */
const SHOW_MS = 320;

/** Progress of one run. Times are the real ones; only the picture is slowed down. */
export function useRunFlow() {
  const [flow, setFlow] = useState<RunFlow | null>(null);
  const line = useRef<Promise<void>>(Promise.resolve());
  const show = useCallback((change: (f: RunFlow) => RunFlow) => {
    line.current = line.current.then(() => new Promise((done) => {
      setFlow((f) => f && change(f));
      window.setTimeout(done, SHOW_MS);
    }));
  }, []);
  const start = useCallback((kind: RunKind) => {
    line.current = Promise.resolve();
    setFlow(startFlow(kind));
  }, []);
  const stage = useCallback((s: RunStage) => {
    const now = performance.now();
    show((f) => enterStage(f, s, now));
  }, [show]);
  const finish = useCallback((summary: RunSummary) => {
    const now = performance.now();
    show((f) => finishFlow(f, summary, now));
  }, [show]);
  const fail = useCallback((error: string) => show((f) => failFlow(f, error)), [show]);
  const close = useCallback(() => setFlow(null), []);
  return { flow, start, stage, finish, fail, close };
}
