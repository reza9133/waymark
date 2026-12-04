import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { ACTION_LABEL, AI_WRITES } from "../lib/actions.js";
import { explorerTx } from "../config.js";
import { contractMessage } from "../lib/format.js";
import { useApp } from "../lib/app.jsx";
import { useWallet } from "../wallet/WalletProvider.jsx";
import { ConsensusSpinner, TrailSpinner } from "./Spinners.jsx";
import { CopyButton } from "./ui.jsx";

const TxCtx = createContext(null);
export const useTx = () => useContext(TxCtx);

const STATUS_TEXT = {
  PENDING: "Queued for the validators", PROPOSING: "Leader is executing the call", COMMITTING: "Validators are voting",
  REVEALING: "Votes are being revealed", ACCEPTED: "Accepted by consensus", FINALIZED: "Finalized",
  UNDETERMINED: "Validators could not agree", CANCELED: "Canceled", LEADER_TIMEOUT: "Leader timed out", VALIDATORS_TIMEOUT: "Validators timed out",
};

export function TxProvider({ children }) {
  const { adapter, practice } = useApp();
  const wallet = useWallet();
  const [tx, setTx] = useState(null);
  const abort = useRef(null);

  const run = useCallback(async (action, { title, meta } = {}) => {
    abort.current = new AbortController();
    setTx({ fn: action.fn, title: title || ACTION_LABEL[action.fn] || action.fn, stage: "ready", result: null });
    let signer;
    try { signer = await wallet.ensureReady(); }
    catch (e) { setTx(null); return { ok: false, error: e }; }
    const result = await adapter.write({ wallet: signer, ...action, meta }, (s) => setTx((t) => (t ? { ...t, ...s } : t)), abort.current.signal);
    const msg = result.ok ? "" : (result.message || contractMessage(result.error));
    setTx((t) => (t ? { ...t, stage: result.ok ? "done" : "failed", hash: result.hash ?? t.hash, result: { ...result, message: msg } } : t));
    return { ...result, message: msg };
  }, [adapter, wallet]);

  const value = useMemo(() => ({ run }), [run]);
  const close = () => { abort.current?.abort(); setTx(null); };

  return (
    <TxCtx.Provider value={value}>
      {children}
      {tx && <TxDialog tx={tx} practice={practice} onClose={close} />}
    </TxCtx.Provider>
  );
}

function TxDialog({ tx, practice, onClose }) {
  const ai = AI_WRITES.has(tx.fn);
  const finished = tx.stage === "done" || tx.stage === "failed";
  const order = ["estimating", "wallet", "submitted", "consensus", "done"];
  const idx = tx.stage === "failed" ? order.indexOf(tx.hash ? "consensus" : "wallet") : Math.max(0, order.indexOf(tx.stage));
  const steps = [
    ["Prepare transaction", "Estimating GenLayer fees for this exact call"],
    ["Confirm in your wallet", practice ? "Simulated: nothing is signed in practice mode" : "Approve the request in your wallet window"],
    ["Submitted", tx.hash ? <span className="mono">{tx.hash.slice(0, 14)}…</span> : "Waiting for a transaction hash"],
    ["Validators reach consensus", ai ? "Validators run the AI step independently and must agree (often a minute or more)." : (STATUS_TEXT[tx.status] || "Validators execute and agree on the result")],
    ["Result", tx.result?.ok ? "Recorded on-chain" : tx.stage === "failed" ? "The call did not succeed" : "Pending"],
  ];
  const state = (i) => (tx.stage === "failed" && i === idx ? "fail" : i < idx || (tx.stage === "done") ? "done" : i === idx ? "active" : "");

  return (
    <div className="backdrop" role="dialog" aria-modal="true" aria-label="Transaction progress">
      <div className="modal wide">
        {finished && <button className="x" onClick={onClose} aria-label="Close">×</button>}
        <h3>{tx.title}</h3>
        {practice && <span className="chip warn">Practice mode · simulated</span>}
        <div className="txhero">
          {tx.stage === "done" ? <svg width="72" height="72" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#e3f4ea" stroke="#0c7a43" strokeWidth="3" /><path d="m19 33 9 9 18-20" fill="none" stroke="#0c7a43" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" style={{ strokeDasharray: 60, strokeDashoffset: 60, animation: "dash .5s .1s forwards" }} /></svg>
            : tx.stage === "failed" ? <svg width="72" height="72" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#fbe6e7" stroke="#c0262d" strokeWidth="3" /><path d="m22 22 20 20M42 22 22 42" stroke="#c0262d" strokeWidth="5" strokeLinecap="round" /></svg>
            : tx.stage === "consensus" || tx.stage === "submitted" ? <ConsensusSpinner size={96} /> : <TrailSpinner size={56} />}
        </div>
        <ol className="txsteps">
          {steps.map(([t, d], i) => (<li key={t} className={state(i)}><span className="ico">{state(i) === "done" ? "✓" : state(i) === "fail" ? "!" : i + 1}</span><div><b>{t}</b><small>{d}</small></div></li>))}
        </ol>
        {tx.stage === "failed" && <div className="notice bad" role="alert"><div><b>Not completed.</b> {tx.result?.message}</div></div>}
        {tx.hash && !practice && (
          <div className="small muted" style={{ marginTop: 12, wordBreak: "break-all" }}>
            Transaction <span className="mono">{tx.hash}</span> <CopyButton value={tx.hash} /> · <a href={explorerTx(tx.hash)} target="_blank" rel="noreferrer">View in explorer ↗</a>
          </div>
        )}
        <div className="row" style={{ marginTop: 12, justifyContent: "flex-end" }}>
          {!finished && tx.stage !== "ready" && <button className="btn ghost sm" onClick={onClose}>Stop waiting</button>}
          {finished && <button className="btn" onClick={onClose} data-testid="tx-close">{tx.stage === "done" ? "Done" : "Close"}</button>}
        </div>
      </div>
    </div>
  );
}
