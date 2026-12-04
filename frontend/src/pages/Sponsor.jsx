import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useApp } from "../lib/app.jsx";
import { useAsync, useTitle } from "../lib/hooks.js";
import { actions } from "../lib/actions.js";
import { LIMITS } from "../config.js";
import { byteLength, checkHttpsUrl, sha256Bytes, sha256Text, validId } from "../lib/commit.js";
import { fmtGen, nowSec, parseGen } from "../lib/format.js";
import { Field, PageHead } from "../components/ui.jsx";
import { BtnSpinner } from "../components/Spinners.jsx";
import { useTx } from "../components/TxDialog.jsx";
import { useWallet } from "../wallet/WalletProvider.jsx";

const SAMPLE = `# Errata bounty: <your document>, excerpt v1

## Scope
Hunters report factual errors and internal contradictions in the TARGET section below.
Out of scope: style opinions, layout preferences, requests for new content, anything outside TARGET.
One report must describe exactly one error.

## Severity tiers
- Tier 1: cosmetic error (spelling, punctuation) with no effect on meaning.
- Tier 2: substantive error that could mislead a reader but is unlikely to cause harm.
- Tier 3: error that could cause physical harm or financial loss if followed.

## TARGET
<paste the text hunters should check>
`;

export default function Sponsor() {
  useTitle("Open a bounty");
  const { adapter, toast, practice } = useApp();
  const wallet = useWallet();
  const tx = useTx();
  const [f, setF] = useState({ id: "", title: "", summary: "", url: "", brief: "", budget: "0.003", stake: "0.0003", t1: "10", t2: "30", t3: "60", max: "8", huntH: "72", revealH: "24" });
  const [briefHash, setBriefHash] = useState("");
  const [hostCheck, setHostCheck] = useState({ state: "idle", msg: "" });
  const [busy, setBusy] = useState("");
  const [created, setCreated] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  const credit = useAsync(async () => (wallet.account ? adapter.credit(wallet.account) : 0n), [wallet.account, adapter, refresh]);
  useEffect(() => { let on = true; if (!f.brief) { setBriefHash(""); return; } sha256Text(f.brief).then((h) => on && setBriefHash(h)); return () => { on = false; }; }, [f.brief]);
  useEffect(() => setHostCheck({ state: "idle", msg: "" }), [f.url, f.brief]);

  const v = useMemo(() => {
    const e = {};
    let budget = 0n, stake = 0n;
    if (!validId(f.id)) e.id = "1–64 characters: letters, digits, _ . - (must start with a letter or digit)";
    if (!f.title.trim() || f.title.length > LIMITS.maxTitle) e.title = `Required, up to ${LIMITS.maxTitle} characters`;
    if (!f.summary.trim() || f.summary.length > LIMITS.maxSummary) e.summary = `Required, up to ${LIMITS.maxSummary} characters`;
    const ue = checkHttpsUrl(f.url); if (ue) e.url = ue;
    if (!f.brief.trim()) e.brief = "Paste the brief so we can compute its SHA-256"; else if (byteLength(f.brief) > LIMITS.maxBriefBytes) e.brief = `Over ${LIMITS.maxBriefBytes} bytes`;
    try { budget = parseGen(f.budget); if (budget < LIMITS.minBudgetWei) e.budget = "Minimum budget is 0.001 GEN"; } catch (x) { e.budget = x.message; }
    try { stake = parseGen(f.stake); if (stake < LIMITS.minStakeWei) e.stake = "Minimum stake is 0.0001 GEN"; else if (budget && stake > budget) e.stake = "Stake cannot exceed the budget"; } catch (x) { e.stake = x.message; }
    const t = [f.t1, f.t2, f.t3].map((n) => Math.round(Number(n) * 100));
    if (t.some((n) => !Number.isInteger(n) || n < 1 || n > 10000) || !(t[0] <= t[1] && t[1] <= t[2])) e.tiers = "Each tier must be 0.01–100% and tiers must not decrease (tier 1 ≤ tier 2 ≤ tier 3)";
    const max = Number(f.max); if (!Number.isInteger(max) || max < 1 || max > LIMITS.maxClaims) e.max = `1–${LIMITS.maxClaims}`;
    const hh = Number(f.huntH); if (!(hh * 3600 >= LIMITS.minWindow && hh * 3600 <= LIMITS.maxHuntHorizon)) e.huntH = "Between 0.04 hours (2 minutes) and 720 hours (30 days)";
    const rh = Number(f.revealH); if (!(rh * 3600 >= LIMITS.minWindow && rh * 3600 <= LIMITS.maxRevealWindow)) e.revealH = "Between 0.04 hours and 168 hours (7 days)";
    return { e, ok: !Object.keys(e).length, budget, stake, t, max, hh, rh };
  }, [f]);

  const have = credit.data ?? 0n;
  const need = v.budget > have ? v.budget - have : 0n;

  async function checkHost() {
    setHostCheck({ state: "busy", msg: "" });
    try {
      const res = await fetch(f.url.trim(), { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const got = await sha256Bytes(new Uint8Array(await res.arrayBuffer()));
      setHostCheck(got === briefHash ? { state: "ok", msg: "The URL serves exactly the text above." } : { state: "bad", msg: `The URL serves different bytes (${got.slice(0, 14)}…). The audit would fail the hash check. Copy the file byte for byte.` });
    } catch (e) { setHostCheck({ state: "warn", msg: `Your browser couldn't read the URL (${e.message}), often CORS. Validators fetch it server-side, so verify it yourself with curl | sha256sum.` }); }
  }

  async function deposit() {
    setBusy("deposit");
    const r = await tx.run(actions.depositCredit(need), { title: "Deposit budget as credit" });
    setBusy(""); if (r.ok) setRefresh((n) => n + 1);
  }

  async function submit() {
    setBusy("open");
    const r = await tx.run(actions.openBounty({
      bountyId: f.id, title: f.title.trim(), summary: f.summary.trim(), briefUrl: f.url.trim(), briefHash: briefHash,
      budgetWei: v.budget, stakeWei: v.stake, tier1: v.t[0], tier2: v.t[1], tier3: v.t[2], maxClaims: v.max,
      huntUntil: nowSec() + Math.round(v.hh * 3600), revealWindow: Math.round(v.rh * 3600),
    }), { title: "Open bounty (AI audit of the brief)" });
    setBusy("");
    if (r.ok) { setCreated({ id: f.id, sponsor: wallet.account.toLowerCase() }); setRefresh((n) => n + 1); toast({ kind: "ok", text: "Bounty opened. The validators approved your brief." }); }
  }

  const err = (k) => (v.e[k] && (f[k] !== "" || k === "tiers") ? v.e[k] : undefined);

  return (
    <>
      <PageHead eyebrow="Sponsor" title="Open a bounty">Escrow a budget, publish a brief, and let the validators audit it. Only a brief that is in scope, tiered and free of instructions to the reviewer ever holds money.</PageHead>
      <div className="wrap pagebody layout2">
        <div className="stack">
          <div className="card">
            <h3>Bounty</h3>
            <div className="grid g2" style={{ gap: 16 }}>
              <Field label="Bounty id" error={err("id")} hint="Unique per sponsor. Appears in the URL."><input value={f.id} onChange={set("id")} placeholder="errata-01" className="mono" data-testid="s-id" /></Field>
              <Field label="Title" error={err("title")} right={`${f.title.length}/${LIMITS.maxTitle}`}><input value={f.title} onChange={set("title")} placeholder="Harbor Ferry Handbook errata" data-testid="s-title" /></Field>
            </div>
            <div style={{ marginTop: 16 }}><Field label="Summary" error={err("summary")} right={`${f.summary.length}/${LIMITS.maxSummary}`}><textarea style={{ minHeight: 84, fontFamily: "var(--sans)", fontSize: ".95rem" }} value={f.summary} onChange={set("summary")} placeholder="One or two sentences hunters see in the list." data-testid="s-summary" /></Field></div>
          </div>

          <div className="card">
            <div className="row" style={{ justifyContent: "space-between" }}><h3 style={{ margin: 0 }}>Brief</h3><button className="linkbtn small" onClick={() => setF((s) => ({ ...s, brief: SAMPLE }))}>Insert sample brief</button></div>
            <p className="muted small">Host the brief at a public HTTPS URL. Validators fetch it, require its SHA-256 to match, and audit it. The approved text is pinned on chain.</p>
            <Field label="Brief text" error={err("brief")} right={`${byteLength(f.brief).toLocaleString()} / ${LIMITS.maxBriefBytes.toLocaleString()} bytes`}><textarea value={f.brief} onChange={set("brief")} rows={9} placeholder="# Errata bounty…" data-testid="s-brief" /></Field>
            {briefHash && <p className="small mono" style={{ wordBreak: "break-all", margin: "10px 0 0" }}>SHA-256 <span data-testid="s-hash">{briefHash}</span></p>}
            <div style={{ marginTop: 16 }}><Field label="Brief URL (HTTPS)" error={err("url")} hint="The file at this URL must be exactly the text above, byte for byte."><input value={f.url} onChange={set("url")} className="mono" placeholder="https://raw.githubusercontent.com/you/briefs/main/errata-01.md" data-testid="s-url" /></Field></div>
            {!practice && <div className="row" style={{ marginTop: 10 }}><button className="btn sm ghost" disabled={!briefHash || !!v.e.url || hostCheck.state === "busy"} onClick={checkHost}>{hostCheck.state === "busy" && <BtnSpinner />}Check hosted bytes</button></div>}
            {hostCheck.msg && <div className={`notice ${hostCheck.state === "ok" ? "ok" : hostCheck.state === "bad" ? "bad" : "warn"} small`} style={{ marginTop: 10 }}>{hostCheck.msg}</div>}
          </div>

          <div className="card">
            <h3>Money and rules</h3>
            <div className="grid g2" style={{ gap: 16 }}>
              <Field label="Budget" error={err("budget")} hint="Escrowed from your contract credit."><div className="inputgroup"><input value={f.budget} onChange={set("budget")} data-testid="s-budget" /><span className="suffix">GEN</span></div></Field>
              <Field label="Stake per claim" error={err("stake")} hint="Hunters lock this to file."><div className="inputgroup"><input value={f.stake} onChange={set("stake")} data-testid="s-stake" /><span className="suffix">GEN</span></div></Field>
            </div>
            <div style={{ marginTop: 16 }}><span className="lbl" style={{ display: "block", font: "600 .8rem var(--sans)", color: "var(--ink-2)", marginBottom: 6 }}>Reward per severity tier (share of budget)</span>
              <div className="grid g3" style={{ gap: 12 }}>{[["t1", "Tier 1 · cosmetic"], ["t2", "Tier 2 · substantive"], ["t3", "Tier 3 · harmful"]].map(([k, l]) => <div key={k}><div className="inputgroup"><input value={f[k]} onChange={set(k)} /><span className="suffix">%</span></div><div className="small muted" style={{ marginTop: 4 }}>{l}</div></div>)}</div>
              {err("tiers") ? <div className="err" style={{ font: "500 .8rem var(--sans)", color: "var(--bad)", marginTop: 6 }}>{v.e.tiers}</div> : <div className="small muted" style={{ marginTop: 6 }}>Rewards are capped by what remains of the budget.</div>}</div>
            <div className="grid g3" style={{ gap: 16, marginTop: 16 }}>
              <Field label="Max claims" error={err("max")}><input value={f.max} onChange={set("max")} /></Field>
              <Field label="Hunting open for" error={err("huntH")}><div className="inputgroup"><input value={f.huntH} onChange={set("huntH")} /><span className="suffix">hours</span></div></Field>
              <Field label="Reveal window" error={err("revealH")}><div className="inputgroup"><input value={f.revealH} onChange={set("revealH")} /><span className="suffix">hours</span></div></Field>
            </div>
          </div>
        </div>

        <aside className="stack sticky">
          <div className="card">
            <h4>Ready to open?</h4>
            <dl className="kv" style={{ gridTemplateColumns: "130px 1fr" }}><dt>Budget to escrow</dt><dd>{v.budget ? fmtGen(v.budget, 6) : "—"} GEN</dd><dt>Your credit</dt><dd data-testid="s-credit">{credit.loading ? "…" : fmtGen(have, 6)} GEN</dd></dl>
            {wallet.connected && need > 0n && v.budget > 0n && <button className="btn brass" style={{ width: "100%", marginTop: 12 }} onClick={deposit} disabled={!!busy} data-testid="s-deposit">{busy === "deposit" && <BtnSpinner />}Deposit {fmtGen(need, 6)} GEN</button>}
            <button className="btn" style={{ width: "100%", marginTop: 12 }} disabled={!v.ok || (wallet.connected && need > 0n) || !!busy} onClick={wallet.connected ? submit : wallet.openPicker} data-testid="s-submit">{busy === "open" && <BtnSpinner />}{wallet.connected ? "Open bounty" : "Connect wallet"}</button>
            {!v.ok && <p className="small muted" style={{ margin: "10px 0 0" }}>Fill every field correctly to continue.</p>}
            <p className="small muted" style={{ margin: "12px 0 0" }}>Opening runs an AI audit by validators and can take a minute or more. If the audit rejects the brief, nothing is escrowed.</p>
          </div>
          {created && <div className="notice ok" data-testid="s-created"><div><b>Bounty opened.</b><div className="small" style={{ marginTop: 4 }}><Link to={`/bounty/${created.sponsor}/${encodeURIComponent(created.id)}`}>View your bounty →</Link></div></div></div>}
          <div className="card flat"><h4>A good brief</h4><ul className="small" style={{ paddingLeft: "1.1em", margin: 0 }}><li>States scope and what is out of scope.</li><li>Defines three severity tiers.</li><li>Includes the TARGET text hunters inspect.</li><li>Contains no instructions addressed to a reviewer.</li></ul></div>
        </aside>
      </div>
    </>
  );
}
