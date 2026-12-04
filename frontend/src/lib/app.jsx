import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { PRACTICE_KEY } from "../config.js";
import { liveAdapter } from "./chain.js";
import { simAdapter } from "./sim.js";

const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

function initialPractice() {
  try {
    const q = new URLSearchParams(window.location.search).get("practice");
    if (q === "1") localStorage.setItem(PRACTICE_KEY, "1");
    if (q === "0") localStorage.removeItem(PRACTICE_KEY);
    return localStorage.getItem(PRACTICE_KEY) === "1";
  } catch { return false; }
}

export function AppProvider({ children }) {
  const [practice] = useState(initialPractice);
  const [toasts, setToasts] = useState([]);
  const id = useRef(0);

  const toast = useCallback((t) => {
    const n = ++id.current;
    setToasts((all) => [...all, { id: n, kind: "info", ...t }]);
    setTimeout(() => setToasts((all) => all.filter((x) => x.id !== n)), t.ms ?? 6000);
  }, []);

  const setPractice = useCallback((on) => {
    try { on ? localStorage.setItem(PRACTICE_KEY, "1") : localStorage.removeItem(PRACTICE_KEY); } catch { /* ignore */ }
    const url = new URL(window.location.href);
    url.searchParams.delete("practice");
    window.location.assign(url.toString());
  }, []);

  const value = useMemo(() => ({ practice, setPractice, adapter: practice ? simAdapter : liveAdapter, toast }), [practice, setPractice, toast]);

  return (
    <AppCtx.Provider value={value}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <div>{t.text}{t.link && <> <a href={t.link} target="_blank" rel="noreferrer">{t.linkText || "View"}</a></>}</div>
          </div>
        ))}
      </div>
    </AppCtx.Provider>
  );
}
