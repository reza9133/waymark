import { useEffect, useRef, useState } from "react";
import { CHAIN } from "../config.js";
import { useWallet } from "../wallet/WalletProvider.jsx";
import { shortAddr } from "../lib/format.js";
import { useApp } from "../lib/app.jsx";
import { BtnSpinner, TrailSpinner } from "./Spinners.jsx";
import { CopyButton } from "./ui.jsx";
import { explorerAddress } from "../config.js";

const chainLabel = (id) => ({ 1: "Ethereum Mainnet", 11155111: "Sepolia", 137: "Polygon", 10: "Optimism", 8453: "Base", 42161: "Arbitrum One", 56: "BNB Chain" }[id] || (id ? `Chain ${id}` : "Unknown network"));

export function WalletButton() {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h);
  }, []);

  if (!w.connected) {
    return <button className="btn sm" onClick={w.openPicker} disabled={w.busy} data-testid="connect">{w.busy ? <BtnSpinner /> : null}Connect wallet</button>;
  }
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button className="wbtn" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="wallet-menu">
        {w.active?.info?.icon && <img src={w.active.info.icon} alt="" />}
        <span className={`dot ${w.onStudionet ? "" : "off"}`} />
        <span className="mono">{shortAddr(w.account, 4)}</span>
      </button>
      {open && (
        <div className="wmenu" role="menu">
          <div className="row" style={{ gap: 10 }}>
            {w.active?.info?.icon && <img src={w.active.info.icon} alt="" width="28" height="28" style={{ borderRadius: 7 }} />}
            <div><b style={{ fontSize: ".95rem" }}>{w.active?.info?.name}</b>
              <div className="small" style={{ color: w.onStudionet ? "var(--ok)" : "var(--warn)", fontWeight: 600 }}>{w.onStudionet ? `● ${CHAIN.name}` : `● ${chainLabel(w.chainId)}`}</div></div>
          </div>
          <div className="addr">{w.account}</div>
          <div className="row" style={{ gap: 4 }}><CopyButton value={w.account} label="Copy address" /><a className="small" href={explorerAddress(w.account)} target="_blank" rel="noreferrer">View on explorer ↗</a></div>
          <div className="sep" />
          {!w.onStudionet && <button className="item" onClick={() => { setOpen(false); w.openSwitch(); }}>⇄ Switch to {CHAIN.name}</button>}
          <button className="item" onClick={() => { setOpen(false); w.openPicker(); }}>⇆ Use another wallet</button>
          <button className="item danger" data-testid="disconnect" onClick={() => { setOpen(false); w.disconnect(); }}>⏻ Disconnect</button>
        </div>
      )}
    </div>
  );
}

export function WalletPicker() {
  const w = useWallet();
  if (!w.pickerOpen) return null;
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && w.closePicker()} role="dialog" aria-modal="true" aria-label="Connect a wallet">
      <div className="modal">
        <button className="x" onClick={w.closePicker} aria-label="Close">×</button>
        <h3>Connect a wallet</h3>
        <p className="muted small" style={{ margin: 0 }}>Waymark discovers browser wallets with EIP-6963, so every installed wallet is listed and you pick exactly which one signs.</p>
        {w.providers.length ? (
          <div className="wlist">
            {w.providers.map((p) => (
              <button key={p.info.uuid} className="wopt" onClick={() => w.connect(p)} disabled={w.busy} data-testid={`wallet-${p.info.rdns || p.info.name}`}>
                <img src={p.info.icon} alt="" />
                <span style={{ flex: 1 }}>{p.info.name}<small>{p.info.rdns}</small></span>
                {w.busy ? <BtnSpinner /> : <span className="muted">→</span>}
              </button>
            ))}
          </div>
        ) : (
          <div className="notice warn" style={{ marginTop: 18 }}>
            <div><b>No wallet detected.</b><div className="small" style={{ marginTop: 4 }}>Install a browser wallet such as MetaMask, Rabby or Coinbase Wallet, then refresh. If one is installed, unlock it and <button className="linkbtn" onClick={w.request}>scan again</button>.</div></div>
          </div>
        )}
      </div>
    </div>
  );
}

/** The "switch to GenLayer" message: shown on connect when the wallet is elsewhere, and on demand. */
export function SwitchNetworkModal() {
  const w = useWallet();
  if (!w.switchOpen || w.onStudionet) return null;
  return (
    <div className="backdrop" role="dialog" aria-modal="true" aria-label="Switch network" onMouseDown={(e) => e.target === e.currentTarget && w.closeSwitch()}>
      <div className="modal">
        <button className="x" onClick={w.closeSwitch} aria-label="Close">×</button>
        <h3>Switch to {CHAIN.name}</h3>
        <p className="muted" style={{ margin: "4px 0 0" }}>Waymark lives on GenLayer Studionet. Your wallet is connected to a different network, so transactions would go to the wrong place.</p>
        <div className="netcompare">
          <div className="bad"><div className="lbl">Your wallet</div><div className="name">{chainLabel(w.chainId)}</div></div>
          <span aria-hidden="true">→</span>
          <div className="good"><div className="lbl">Required</div><div className="name">{CHAIN.name}</div><div className="small muted mono">chain id {CHAIN.id}</div></div>
        </div>
        {w.switchError && <div className="notice bad" style={{ marginBottom: 14 }}>{w.switchError}</div>}
        <div className="row">
          <button className="btn" onClick={w.switchNetwork} disabled={w.switching} data-testid="switch-network">{w.switching && <BtnSpinner />}Switch network</button>
          <button className="btn ghost" onClick={w.closeSwitch}>Not now</button>
        </div>
        <p className="muted small" style={{ margin: "14px 0 0" }}>If {CHAIN.name} is not in your wallet yet, we will ask your wallet to add it (RPC {CHAIN.rpcUrl.replace("https://", "")}, currency GEN).</p>
      </div>
    </div>
  );
}

export function NetworkBar() {
  const w = useWallet();
  if (!w.connected || w.onStudionet) return null;
  return (
    <div className="netbar" role="alert" data-testid="netbar">
      <div className="wrap">
        <span>⚠ <b>Wrong network.</b> Your wallet is on {chainLabel(w.chainId)}; Waymark needs {CHAIN.name}.</span>
        <button className="btn sm brass" onClick={w.switchNetwork} disabled={w.switching}>{w.switching && <BtnSpinner />}Switch network</button>
      </div>
    </div>
  );
}

export function PracticeBar() {
  const { practice, setPractice } = useApp();
  if (!practice) return null;
  return (
    <div className="practice-bar" data-testid="practice-bar">
      <div className="wrap">
        <span>◈ <b>Practice mode.</b> Contract calls are simulated in your browser. Nothing is signed or sent to Studionet.</span>
        <button className="linkbtn" onClick={() => setPractice(false)} style={{ color: "#6e4a0b", fontWeight: 600 }}>Switch to live Studionet</button>
      </div>
    </div>
  );
}
export { TrailSpinner };
