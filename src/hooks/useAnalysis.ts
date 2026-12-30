import { useCallback, useEffect, useRef, useState } from 'react';
import { runJob, type AnalysisJobs } from '../engine/analysis';
import { runInBackground } from '../engine/analysisClient';

type RunKind = 'roof' | 'truss';
type Inp<K extends RunKind> = Parameters<AnalysisJobs[K]>[0];
type Run<K extends RunKind> = ReturnType<AnalysisJobs[K]>;

/**
 * Keeps the analysis of `inp` up to date without blocking the page.
 * While a new result is on its way, `run` is the previous complete one (its own inputs, model and results together) and
 * `busy` is true. Only one job is in flight; edits made meanwhile are answered by one more job with the latest inputs.
 * `flush()` returns the result of the current inputs at once, for saving, exporting and printing.
 */
export function useAnalysis<K extends RunKind>(kind: K, inp: Inp<K>) {
  // `src` is the input object the run was made from: a run from the worker carries a copy, not the object itself
  const [state, setState] = useState<{ src: Inp<K>; run: Run<K> }>(() => ({ src: inp, run: runJob(kind, inp) }));
  const latest = useRef({ inp, state });
  latest.current = { inp, state };
  const inFlight = useRef(false);

  const pump = useCallback(function next() {
    if (inFlight.current) return;
    const src = latest.current.inp;
    if (latest.current.state.src === src) return;
    inFlight.current = true;
    runInBackground(kind, src)
      .catch(() => runJob(kind, src)) // a job that fails there fails here too, with its real error
      .then(
        (run) => {
          inFlight.current = false;
          // A flush may already have stored a newer result
          if (latest.current.state.src !== latest.current.inp) {
            latest.current.state = { src, run };
            setState({ src, run });
          }
          next();
        },
        (err) => {
          inFlight.current = false;
          setState(() => {
            throw err;
          });
        }
      );
  }, [kind]);

  useEffect(pump, [pump, inp]);

  const flush = useCallback((): Run<K> => {
    const { inp: src, state: cur } = latest.current;
    if (cur.src === src) return cur.run;
    const next = { src, run: runJob(kind, src) };
    latest.current.state = next;
    setState(next);
    return next.run;
  }, [kind]);

  return { run: state.run, busy: state.src !== inp, flush };
}
