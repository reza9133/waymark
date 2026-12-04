import { useEffect, useState } from "react";
import { actions } from "../lib/actions.js";
import { checkHttpsUrl, sha256Bytes, validHash, validSalt, vaultFind, vaultPatch } from "../lib/commit.js";
import { useApp } from "../lib/app.jsx";
import { useTx } from "./TxDialog.jsx";
import { useWallet } from "../wallet/WalletProvider.jsx";
import { BtnSpinner } from "./Spinners.jsx";
import { Field } from "./ui.jsx";

/** Reveal a sealed claim. Pre-fills hash, salt and report from this device's vault when possible. */
export default function RevealPanel({ sponsor, bountyId, claim, onDone }) {
  const { toast, practice } = useApp();
  const wallet = useWallet();
  const tx = useTx();
  const saved = vaultFind({ sponsor, bountyId, hunter: claim.hunter, commitment: claim.commitment });
  const [url, setUrl] = useState(saved?.reportUrl || "");
  const [hash, setHash] = useState(saved?.reportHash || "");
  const [salt, setSalt] = useState(saved?.salt || "");
  const [check, setCheck] = useState({ state: "idle", msg: "" });
  const [busy, setBusy] = useState(false);

  useEffect(() => { setCheck({ state: "idle", msg: "" }); }, [url, hash]);

  const urlErr = url ? checkHttpsUrl(url) : "";
  const ready = url && !urlErr && validHash(hash.trim().toLowerCase()) && validSalt(salt.trim());

  async function verifyHosted() {
    setCheck({ state: "busy", msg: "" });
    try {
      const res = await fetch(url.trim(), { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const got = await sha256Bytes(new Uint8Array(await res.arrayBuffer()));
      setCheck(got === hash.trim().toLowerCase()
        ? { state: "ok", msg: "The hosted bytes hash to exactly your sealed report hash." }
        : { state: "bad", msg: `The hosted file hashes to ${got.slice(0, 14)}…, not your sealed hash. Validators would disqualify this claim.` });
    } catch (e) {
      setCheck({ state: "warn", msg: `Your browser could not read that URL (${e.message}); often a CORS restriction. Validators fetch it from the network, so this is not necessarily a problem.` });
    }
  }

  async function submit() {
    setBusy(true);
    const r = await tx.run(actions.revealClaim(sponsor, bountyId, claim.seq, url.trim(), hash.trim().toLowerCase(), salt.trim()),
      { title: `Reveal claim #${claim.number}`, meta: { reportText: saved?.reportText } });
    setBusy(false);
    if (r.ok) { vaultPatch(claim.commitment, { reportUrl: url.trim(), revealed: true }); toast({ kind: "ok", text: `Claim #${claim.number} revealed. It can now be reviewed in filing order.` }); onDone?.(); }
  }

  return (
    <div className="stack">
      {!saved && <div className="notice warn small"><div><b>No saved secret on this device.</b> Paste the report hash and salt you got when you sealed this claim. Without the exact salt the reveal is refused.</div></div>}
      <Field label="Report URL (HTTPS)" error={urlErr} hint="Where validators can fetch the report, e.g. a raw GitHub URL. The bytes must hash to the sealed report hash.">
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://raw.githubusercontent.com/you/reports/main/report.md" className="mono" data-testid="reveal-url" />
      </Field>
      <div className="grid g2" style={{ gap: 14 }}>
        <Field label="Report hash"><input className="mono" value={hash} onChange={(e) => setHash(e.target.value)} placeholder="0x…" data-testid="reveal-hash" /></Field>
        <Field label="Salt"><input className="mono" value={salt} onChange={(e) => setSalt(e.target.value)} placeholder="your private salt" data-testid="reveal-salt" /></Field>
      </div>
      {check.msg && <div className={`notice ${check.state === "ok" ? "ok" : check.state === "bad" ? "bad" : "warn"} small`}>{check.msg}</div>}
      <div className="row">
        <button className="btn" disabled={!ready || busy} onClick={submit} data-testid="reveal-submit">{busy && <BtnSpinner />}Reveal claim #{claim.number}</button>
        {!practice && <button className="btn ghost" disabled={!url || !!urlErr || !validHash(hash.trim().toLowerCase()) || check.state === "busy"} onClick={verifyHosted}>{check.state === "busy" && <BtnSpinner />}Check hosted bytes</button>}
        {!wallet.connected && <span className="small muted">You will be asked to connect a wallet.</span>}
      </div>
    </div>
  );
}
