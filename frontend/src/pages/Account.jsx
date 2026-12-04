import { useState } from "react";
import { useApp } from "../lib/app.jsx";
import { useAsync, useTitle } from "../lib/hooks.js";
import { actions } from "../lib/actions.js";
import { fmtGen, isAddress, parseGen } from "../lib/format.js";
import { Address, ErrorBox, Field, Loading, PageHead } from "../components/ui.jsx";
import { BtnSpinner } from "../components/Spinners.jsx";
import { useTx } from "../components/TxDialog.jsx";
import { useWallet } from "../wallet/WalletProvider.jsx";

function Standing({ owner }) {
  const { adapter } = useApp();
  const { data, error, loading, reload } = useAsync(() => adapter.standing(owner), [owner, adapter]);
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const n = (k) => Number(data[k] ?? 0);
  return (
    <div className="grid g2" data-testid="standing">
      <div className="card flat"><h4>As a hunter</h4><dl className="kv" style={{ gridTemplateColumns: "150px 1fr" }}>
        <dt>Claims filed</dt><dd>{n("claims_filed")}</dd><dt>Accepted</dt><dd>{n("claims_accepted")}</dd><dt>Duplicates</dt><dd>{n("claims_duplicate")}</dd>
        <dt>Rejected</dt><dd>{n("claims_rejected")}</dd><dt>Disqualified / lapsed</dt><dd>{n("claims_disqualified")} / {n("claims_lapsed")}</dd><dt>Earned</dt><dd><b>{fmtGen(data.earned_wei, 6)} GEN</b></dd></dl></div>
      <div className="card flat"><h4>As a sponsor</h4><dl className="kv" style={{ gridTemplateColumns: "150px 1fr" }}>
        <dt>Bounties opened</dt><dd>{n("bounties_opened")} ({n("bounties_closed")} closed)</dd><dt>Claims received</dt><dd>{n("claims_received")}</dd>
        <dt>Budget escrowed</dt><dd>{fmtGen(data.budget_escrowed_wei, 6)} GEN</dd><dt>Rewards paid</dt><dd>{fmtGen(data.rewards_paid_wei, 6)} GEN</dd><dt>Forfeits collected</dt><dd>{fmtGen(data.forfeits_collected_wei, 6)} GEN</dd></dl></div>
    </div>
  );
}

export default function Account() {
  useTitle("Account");
  const { adapter, toast } = useApp();
  const wallet = useWallet();
  const tx = useTx();
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState("");
  const [rk, setRk] = useState(0);
  const [lookup, setLookup] = useState("");
  const credit = useAsync(async () => (wallet.account ? adapter.credit(wallet.account) : 0n), [wallet.account, adapter, rk]);
  const have = credit.data ?? 0n;

  async function deposit() {
    let v; try { v = parseGen(amount); } catch (e) { toast({ kind: "bad", text: e.message }); return; }
    setBusy("d"); const r = await tx.run(actions.depositCredit(v), { title: "Deposit GEN as credit" }); setBusy("");
    if (r.ok) { setAmount(""); setRk((n) => n + 1); }
  }
  async function withdraw() {
    setBusy("w"); const r = await tx.run(actions.withdrawCredit(), { title: "Withdraw credit" }); setBusy("");
    if (r.ok) { setRk((n) => n + 1); toast({ kind: "ok", text: `Withdrew ${fmtGen(have, 6)} GEN to your wallet.` }); }
  }

  return (
    <>
      <PageHead eyebrow="Account" title="Credit and standing">Waymark never pushes money to anyone. Rewards, refunds and forfeits become credit on the contract, and you withdraw your own credit in one transaction.</PageHead>
      <div className="wrap pagebody stack">
        {!wallet.connected ? (
          <div className="card center" style={{ padding: 48 }}><h3>Connect a wallet to see your credit</h3><p className="muted">Waymark discovers wallets with EIP-6963.</p><button className="btn" onClick={wallet.openPicker}>Connect wallet</button></div>
        ) : (<>
          <div className="grid g2">
            <div className="card"><div className="small muted">Connected as</div><div style={{ margin: "6px 0 18px" }}><Address value={wallet.account} full n={8} /></div>
              <div className="small muted">Available credit</div><div style={{ font: "600 2.4rem/1.1 var(--serif)", margin: "4px 0 16px" }} data-testid="avail-credit">{credit.loading ? "…" : fmtGen(have, 6)} <span className="muted" style={{ fontSize: "1.1rem" }}>GEN</span></div>
              <button className="btn" onClick={withdraw} disabled={have <= 0n || !!busy} data-testid="withdraw">{busy === "w" && <BtnSpinner />}Withdraw all credit</button></div>
            <div className="card"><h3>Deposit credit</h3><p className="muted small">Credit funds bounty budgets and claim stakes. It stays yours until it is escrowed or staked.</p>
              <Field label="Amount"><div className="inputgroup"><input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.01" data-testid="deposit-amount" /><span className="suffix">GEN</span></div></Field>
              <button className="btn brass" style={{ marginTop: 14 }} onClick={deposit} disabled={!amount || !!busy} data-testid="deposit-btn">{busy === "d" && <BtnSpinner />}Deposit</button></div>
          </div>
          <h2 style={{ marginTop: 30 }}>Your standing</h2>
          <Standing key={wallet.account + rk} owner={wallet.account} />
        </>)}
        <h2 style={{ marginTop: 30 }}>Look up any address</h2>
        <p className="muted small" style={{ marginTop: -8 }}>Public reputation is on-chain. Check a sponsor before you spend effort on their bounty.</p>
        <div className="row"><input style={{ maxWidth: 480 }} className="mono" placeholder="0x…" value={lookup} onChange={(e) => setLookup(e.target.value.trim())} aria-label="Address to look up" /></div>
        {isAddress(lookup) && <Standing owner={lookup} key={lookup} />}
      </div>
    </>
  );
}
