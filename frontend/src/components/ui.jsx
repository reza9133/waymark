import { useEffect, useRef, useState } from "react";
import { explorerAddress } from "../config.js";
import { shortAddr } from "../lib/format.js";
import { TrailSpinner } from "./Spinners.jsx";

export function CopyButton({ value, label = "Copy" }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className="copy" title={label} aria-label={label} onClick={async (e) => {
      e.preventDefault(); e.stopPropagation();
      try { await navigator.clipboard.writeText(value); setOk(true); setTimeout(() => setOk(false), 1400); } catch { /* clipboard blocked */ }
    }}>
      {ok ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#0c7a43" strokeWidth="2.6"><path d="m5 12 5 5 9-10" /></svg>
        : <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></svg>}
    </button>
  );
}

export function Address({ value, n = 5, full = false, link = true }) {
  if (!value) return <span className="muted">—</span>;
  const text = full ? value : shortAddr(value, n);
  return (
    <span className="addr">
      {link ? <a href={explorerAddress(value)} target="_blank" rel="noreferrer" title={value}>{text}</a> : <span title={value}>{text}</span>}
      <CopyButton value={value} label="Copy address" />
    </span>
  );
}

const STATUS = {
  open: ["ok", "Open", true], closed: ["", "Closed"],
  filed: ["info", "Sealed"], revealed: ["warn", "Revealed · awaiting review", true],
  accepted: ["ok", "Accepted"], duplicate: ["warn", "Duplicate"], rejected: ["bad", "Rejected"],
  disqualified: ["bad", "Disqualified"], lapsed: ["bad", "Lapsed"], unresolved: ["", "Unresolved · refunded"], unreviewed: ["", "Unreviewed · refunded"],
};
export function StatusBadge({ status }) {
  const [cls, label, live] = STATUS[status] || ["", status || "—"];
  return <span className={`chip ${cls} ${live ? "live" : ""}`}><i />{label}</span>;
}

export const Skeleton = ({ w = "100%", h = 16, style }) => <div className="skeleton" style={{ width: w, height: h, ...style }} />;

export function Reveal({ children, delay = 0, as: Tag = "div", className = "", ...rest }) {
  const ref = useRef(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { setSeen(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <Tag ref={ref} className={`reveal ${seen ? "in" : ""} ${className}`} style={{ transitionDelay: `${delay}ms` }} {...rest}>{children}</Tag>;
}

export function CountUp({ to, duration = 900, format = (n) => Math.round(n).toLocaleString() }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    const target = Number(to) || 0;
    if (!target) { setV(0); return; }
    let raf; const t0 = performance.now();
    const tick = (t) => { const p = Math.min(1, (t - t0) / duration); setV(target * (1 - Math.pow(1 - p, 3))); if (p < 1) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, duration]);
  return <>{format(v)}</>;
}

export function ErrorBox({ error, onRetry, title = "Could not load data from Studionet" }) {
  const msg = error?.shortMessage || error?.message || String(error || "");
  return (
    <div className="notice bad" role="alert">
      <div style={{ flex: 1 }}>
        <b>{title}</b>
        <div className="small" style={{ marginTop: 4, wordBreak: "break-word" }}>{msg.slice(0, 300)}</div>
        <div className="small muted" style={{ marginTop: 6 }}>Studionet allows about 60 requests per minute per IP, so a burst of reads can be throttled. Wait a few seconds and retry.</div>
      </div>
      {onRetry && <button className="btn sm ghost" onClick={onRetry}>Retry</button>}
    </div>
  );
}

export const Empty = ({ title, children, action }) => (
  <div className="empty"><h3>{title}</h3><p>{children}</p>{action}</div>
);

export function Loading({ label }) {
  return <div className="pageloader"><TrailSpinner size={52} />{label && <p className="muted small">{label}</p>}</div>;
}

export function PageHead({ eyebrow, title, children }) {
  return (
    <header className="pagehead"><div className="wrap">
      {eyebrow && <div className="eyebrow">{eyebrow}</div>}
      <h1>{title}</h1>{children && <p>{children}</p>}
    </div></header>
  );
}

export function Field({ label, hint, error, right, children }) {
  return (
    <label className="field">
      <span className="lbl"><span>{label}</span>{right && <span className="muted" style={{ fontWeight: 500 }}>{right}</span>}</span>
      {children}
      {error ? <div className="err">{error}</div> : hint ? <div className="hint">{hint}</div> : null}
    </label>
  );
}

export const Ext = ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}<span aria-hidden="true" style={{ fontSize: ".8em" }}> ↗</span></a>;
