import { useCallback, useEffect, useRef, useState } from "react";

/** Load data with loading/error state and optional visibility-aware polling. */
export function useAsync(fn, deps = [], { poll = 0 } = {}) {
  const [state, setState] = useState({ data: undefined, error: null, loading: true });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const alive = useRef(true);

  const run = useCallback(async (silent = false) => {
    if (!silent) setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await fnRef.current();
      if (alive.current) setState({ data, error: null, loading: false });
    } catch (error) {
      if (alive.current) setState((s) => ({ data: silent ? s.data : undefined, error, loading: false }));
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    run(false);
    let t;
    if (poll) t = setInterval(() => { if (document.visibilityState === "visible") run(true); }, poll);
    return () => { alive.current = false; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { ...state, reload: () => run(false), refresh: () => run(true) };
}

export function useNow(intervalMs = 1000) {
  const [n, setN] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => { const t = setInterval(() => setN(Math.floor(Date.now() / 1000)), intervalMs); return () => clearInterval(t); }, [intervalMs]);
  return n;
}

export function useTitle(title) {
  useEffect(() => { document.title = title ? `${title} · Waymark` : "Waymark · First-finder bounties on GenLayer"; }, [title]);
}
