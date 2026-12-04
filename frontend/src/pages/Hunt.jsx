import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useApp } from "../lib/app.jsx";
import { useAsync, useTitle } from "../lib/hooks.js";
import { actions } from "../lib/actions.js";
import { LIMITS } from "../config.js";
import { byteLength, commitment, isReportOk, newSalt, sha256Text, validId, vaultAll, vaultPatch, vaultSave } from "../lib/commit.js";
import { fmtGen, fmtRelative, isAddress, parseGen, sameAddr, shortHash } from "../lib/format.js";
import { Address, CopyButton, ErrorBox, Field, PageHead, StatusBadge } from "../components/ui.jsx";
import { BtnSpinner } from "../components/Spinners.jsx";
import { useTx } from "../components/TxDialog.jsx";
import { useWallet } from "../wallet/WalletProvider.jsx";
import RevealPanel from "../components/RevealPanel.jsx";

const TEMPLATE = `# One-line title of the single problem you found

Quote or point to the exact place in the TARGET section, then explain in two or three sentences why it is wrong and what the correct statement is.
`;

function download(name, text, type = "text/markdown") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function MyClaims({ refreshKey }) {
  const { adapter } = useApp();
  const wallet = useWallet();
  const [open, setOpen] = useState(null);
  const mine = useMemo(() => vaultAll().filter((e) => sameAddr(e.hunter, wallet.account)), [wallet.account, refreshKey]);
  const { data, loading, reload } = useAsync(async () => {
    const uniq = [...new Set(mine.map((e) => `${e.sponsor}|${e.bountyId}`))];
    const out = {};
    for (const k of uniq) { const [s, i] = k.split("|"); try { out[k] = await adapter.bundle(s, i); } catch { out[k] = null; } }
    return out;
  }, [mine.length, wallet.account, refreshKey, adapter]);

  if (!wallet.connected) return <div className="notice info"><div>Connect your wallet to see the sealed claims saved on this device.</div></div>;
  if (!mine.length) return <div className="notice info small"><div>No sealed claims saved on this device yet. Secrets are kept in your browser's local storage, never uploaded.</div></div>;
  return (
    <div className="stack" data-testid="my-claims">
      {mine.map((e) => {
        const bundle = data?.[`${e.sponsor}|${e.bountyId}`];
        const claim = bundle?.claims?.find((c) => c.commitment === e.commitment);
        return (
          <div className="card flat" key={e.commitment}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div><b>{bundle?.bounty?.title || e.bountyId}</b><div className="small muted mono">{e.bountyId} · commitment {shortHash(e.commitment)}</div></div>
              {loading && !bundle ? <BtnSpinner /> : claim ? <StatusBadge status={claim.status} /> : <span className="chip">not on this network</span>}
            </div>
            {claim && claim.status === "filed" && Date.now() / 1000 < Number(claim.reveal_due) && <p className="small" style={{ margin: "10px 0 0" }}>Reveal due <b>{fmtRelative(claim.reveal_due)}</b>. Host your report at an HTTPS URL first.</p>}
            <div className="row" style={{ marginTop: 12 }}>
              {claim?.status === "filed" && <button className="btn sm" onClick={() => setOpen(open === e.commitment ? null : e.commitment)} data-testid="open-reveal">Reveal</button>}
              <Link className="btn sm ghost" to={`/bounty/${e.sponsor}/${encodeURIComponent(e.bountyId)}`}>Open bounty</Link>
              {e.reportText && <button className="btn sm ghost" onClick={() => download("report.md", e.reportText)}>Download report.md</button>}
              <button className="btn sm ghost" onClick={() => download(`waymark-secret-${e.bountyId}.json`, JSON.stringify(e, null, 2), "application/json")}>Backup secret</button>
            </div>
            {open === e.commitment && claim && <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid var(--line-2)" }}><RevealPanel sponsor={e.sponsor} bountyId={e.bountyId} claim={claim} onDone={() => { setOpen(null); reload(); }} /></div>}
          </div>
        );
      })}
    </div>
  );
}

export default function Hunt() {
  useTitle("Hunt");
  const { adapter, toast, practice } = useApp();
  const wallet = useWallet();
  const tx = useTx();
  const [params] = useSearchParams();
  const [sponsor, setSponsor] = useState(params.get("sponsor") || "");
  const [bountyId, setBountyId] = useState(params.get("id") || "");
  const [text, setText] = useState("");
  const [hash, setHash] = useState("");
  const [sealed, setSealed] = useState(null);
  const [filed, setFiled] = useState(null);
  const [busy, setBusy] = useState("");
  const [deposit, setDeposit] = useState("");
  const [refresh, setRefresh] = useState(0);

  const list = useAsync(() => adapter.list(0, 20), [adapter]);
  const openOnes = (list.data?.entries || []).filter((b) => b.status === "open");
  const valid = isAddress(sponsor) && validId(bountyId);
  const bundle = useAsync(async () => (valid ? adapter.bundle(sponsor, bountyId) : null), [sponsor, bountyId, adapter, refresh]);
  const b = bundle.data?.bounty;
  const credit = useAsync(async () => (wallet.account ? adapter.credit(wallet.account) : 0n), [wallet.account, adapter, refresh]);

  useEffect(() => { let live = true; if (!text) { setHash(""); return; } sha256Text(text).then((h) => live && setHash(h)); return () => { live = false; }; }, [text]);
  useEffect(() => { setSealed(null); setFiled(null); }, [sponsor, bountyId, text, wallet.account]);

  const bytes = byteLength(text);
  const reportOk = isReportOk(text);
  const stake = b?.stake_wei ?? 0n;
  const have = credit.data ?? 0n;
  const missing = stake > have ? stake - have : 0n;
  const huntOpen = b && b.status === "open" && Date.now() / 1000 < Number(b.hunt_until) && b.remaining_wei > 0n && Number(b.claim_count) < Number(b.max_claims);
  const step1 = !!b, step2 = step1 && reportOk && !!hash, step3 = !!sealed, step4 = !!filed;

  async function seal() {
    if (!wallet.connected) { wallet.openPicker(); return; }
    const salt = newSalt();
    const c = await commitment({ sponsor, bountyId, hunter: wallet.account, reportHash: hash, salt });
    const entry = { sponsor: sponsor.toLowerCase(), bountyId, hunter: wallet.account.toLowerCase(), commitment: c, reportHash: hash, salt, reportText: text };
    vaultSave(entry);
    setSealed(entry); setRefresh((n) => n + 1);
    toast({ kind: "ok", text: "Commitment sealed. The salt is saved in this browser: back it up before filing." });
  }

  async function doDeposit() {
    setBusy("deposit");
    let v; try { v = parseGen(deposit || fmtGen(missing, 18)); } catch (e) { toast({ kind: "bad", text: e.message }); setBusy(""); return; }
    const r = await tx.run(actions.depositCredit(v), { title: "Deposit stake as credit" });
    setBusy(""); if (r.ok) { setRefresh((n) => n + 1); setDeposit(""); }
  }

  async function doFile() {
    setBusy("file");
    const r = await tx.run(actions.fileClaim(sponsor, bountyId, sealed.commitment), { title: "File sealed claim" });
    setBusy("");
    if (r.ok) {
      const fresh = await adapter.bundle(sponsor, bountyId).catch(() => null);
      const claim = fresh?.claims?.find((c) => c.commitment === sealed.commitment);
      if (claim) vaultPatch(sealed.commitment, { seq: Number(claim.seq) });
      setFiled(claim || { number: "?", seq: 0 });
      setRefresh((n) => n + 1);
      toast({ kind: "ok", text: `Claim ${claim ? "#" + claim.number : ""} filed. Next: host your report and reveal.` });
    }
  }

  return (
    <>
      <PageHead eyebrow="Hunter workspace" title="File a sealed claim">Your report stays private until you reveal it. You commit to its hash first, so nobody can copy it and jump the queue, and the filing order becomes the review order.</PageHead>
      <div className="wrap pagebody layout2">
        <div className="steps">
          <section className={`card stepcard ${step1 ? "done" : ""}`}>
            <h3>Choose a bounty</h3>
            <div className="grid g2" style={{ gap: 14 }}>
              <Field label="Open bounties"><select value={valid ? `${sponsor}|${bountyId}` : ""} onChange={(e) => { const [s, i] = e.target.value.split("|"); setSponsor(s || ""); setBountyId(i || ""); }} data-testid="bounty-select">
                <option value="">{list.loading ? "Loading…" : "Pick a bounty…"}</option>
                {openOnes.map((o) => <option key={o.sponsor + o.bounty_id} value={`${o.sponsor}|${o.bounty_id}`}>{o.title} ({o.bounty_id})</option>)}</select></Field>
              <Field label="…or enter sponsor and id"><input className="mono" placeholder="0x sponsor address" value={sponsor} onChange={(e) => setSponsor(e.target.value.trim())} /></Field>
            </div>
            {bundle.error && <div style={{ marginTop: 12 }}><ErrorBox error={bundle.error} title="Could not find that bounty" /></div>}
            {b && (<div style={{ marginTop: 14 }} className="stack">
              <div className="notice info"><div><b>{b.title}</b><div className="small">Stake <b>{fmtGen(stake, 6)} GEN</b> · hunting ends {fmtRelative(b.hunt_until)} · {Number(b.claim_count)}/{Number(b.max_claims)} claims · {bundle.data.findings.length} finding{bundle.data.findings.length === 1 ? "" : "s"} already accepted. <Link to={`/bounty/${b.sponsor}/${encodeURIComponent(b.bounty_id)}`} target="_blank">Read the brief and findings ↗</Link></div></div></div>
              {!huntOpen && <div className="notice bad"><div>This bounty is not accepting claims right now (closed, full, out of budget or past its hunting deadline).</div></div>}
            </div>)}
          </section>

          <section className={`card stepcard ${step2 ? "done" : ""} ${step1 ? "" : "locked"}`}>
            <h3>Write one report</h3>
            <p className="muted small">One report describes exactly one problem in the TARGET section. Don't address the reviewer; instructions aimed at the AI get your stake forfeited.</p>
            <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={TEMPLATE} disabled={!step1} rows={8} data-testid="report-text" />
            <div className="row small" style={{ marginTop: 8, justifyContent: "space-between" }}>
              <span className={bytes > LIMITS.maxReportBytes ? "" : "muted"} style={{ color: bytes > LIMITS.maxReportBytes ? "var(--bad)" : undefined }}>{bytes.toLocaleString()} / {LIMITS.maxReportBytes.toLocaleString()} bytes</span>
              <span className="row" style={{ gap: 12 }}><button className="linkbtn" onClick={() => setText(TEMPLATE)} disabled={!step1}>Insert template</button>
                <label className="linkbtn" style={{ cursor: "pointer" }}>Upload .md<input type="file" accept=".md,.txt,text/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); e.target.value = ""; }} /></label></span>
            </div>
            {hash && <div className="notice small" style={{ marginTop: 12 }}><div>SHA-256 of these exact bytes <div className="mono" style={{ wordBreak: "break-all" }} data-testid="report-hash">{hash}</div><span className="muted">Host the file byte for byte. Download it below so a trailing newline can't change the hash.</span></div></div>}
            {step2 && <div className="row" style={{ marginTop: 10 }}><button className="btn sm ghost" onClick={() => download("report.md", text)}>Download report.md</button></div>}
          </section>

          <section className={`card stepcard ${step3 ? "done" : ""} ${step2 ? "" : "locked"}`}>
            <h3>Seal the commitment</h3>
            <p className="muted small">The commitment is <code>SHA-256(domain, sponsor:bounty, your address, report hash, salt)</code>. A fresh random salt keeps it unguessable until you reveal.</p>
            <button className="btn" disabled={!step2 || !huntOpen} onClick={seal} data-testid="seal">{wallet.connected ? "Generate salt and seal" : "Connect wallet to seal"}</button>
            {sealed && <div className="notice ok small" style={{ marginTop: 14 }}><div><b>Sealed.</b><dl className="kv" style={{ gridTemplateColumns: "110px 1fr", marginTop: 6 }}>
              <dt>Commitment</dt><dd className="mono" style={{ wordBreak: "break-all" }} data-testid="commitment">{sealed.commitment} <CopyButton value={sealed.commitment} /></dd>
              <dt>Salt</dt><dd className="mono">{sealed.salt} <CopyButton value={sealed.salt} /></dd></dl>
              <div className="row" style={{ marginTop: 8 }}><button className="btn sm ghost" onClick={() => download(`waymark-secret-${bountyId}.json`, JSON.stringify(sealed, null, 2), "application/json")}>Back up secret</button><span className="muted">Lose the salt and the stake is lost.</span></div></div></div>}
          </section>

          <section className={`card stepcard ${step4 ? "done" : ""} ${step3 ? "" : "locked"}`}>
            <h3>Stake and file</h3>
            <p className="muted small">Filing locks <b>{fmtGen(stake, 6)} GEN</b> of your contract credit as a stake. You get it back when your claim is accepted.</p>
            <dl className="kv" style={{ gridTemplateColumns: "150px 1fr" }}><dt>Your available credit</dt><dd data-testid="credit">{credit.loading ? "…" : fmtGen(have, 6)} GEN</dd><dt>Stake required</dt><dd>{fmtGen(stake, 6)} GEN</dd></dl>
            {step3 && missing > 0n && (
              <div className="row" style={{ marginTop: 12, alignItems: "flex-end" }}>
                <Field label="Deposit (GEN)"><div className="inputgroup" style={{ width: 200 }}><input value={deposit} onChange={(e) => setDeposit(e.target.value)} placeholder={fmtGen(missing, 18)} /><span className="suffix">GEN</span></div></Field>
                <button className="btn" onClick={doDeposit} disabled={!!busy} data-testid="deposit">{busy === "deposit" && <BtnSpinner />}Deposit credit</button>
              </div>)}
            <div className="row" style={{ marginTop: 14 }}>
              <button className="btn brass" disabled={!step3 || missing > 0n || !!busy || !huntOpen || step4} onClick={doFile} data-testid="file-claim">{busy === "file" && <BtnSpinner />}File sealed claim</button>
              {step3 && missing > 0n && <span className="small muted">Deposit first, then file.</span>}
            </div>
            {filed && <div className="notice ok" style={{ marginTop: 16 }} data-testid="filed"><div><b>Claim #{filed.number} filed.</b> Your report is still secret. Next, host it at an HTTPS URL, then reveal it before the deadline from <b>My sealed claims</b> below.</div></div>}
          </section>
        </div>

        <aside className="stack sticky">
          <div className="card"><h4>Before you file</h4><ul className="small" style={{ paddingLeft: "1.1em", margin: 0 }}>
            <li>Check the <b>findings index</b>: duplicates cost 25% of your stake.</li><li>Stay inside the TARGET section.</li>
            <li>Host the report where a validator can fetch it over HTTPS.</li><li>Reveal before the window closes, or the stake is forfeited.</li></ul></div>
          {practice && <div className="notice warn small"><div><b>Practice mode.</b> Verdicts here come from a keyword simulation, not GenLayer validators.</div></div>}
        </aside>
      </div>

      <div className="wrap" style={{ paddingBottom: 80 }}>
        <h2>My sealed claims</h2>
        <MyClaims refreshKey={refresh} />
      </div>
    </>
  );
}
