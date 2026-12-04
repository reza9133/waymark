import { useApp } from "../lib/app.jsx";
import { useAsync, useTitle } from "../lib/hooks.js";
import { CHAIN, CONTRACT_ADDRESS, LINKS } from "../config.js";
import { fmtDuration, fmtGen } from "../lib/format.js";
import { Address, CopyButton, ErrorBox, Ext, Loading, PageHead } from "../components/ui.jsx";
import { useWallet } from "../wallet/WalletProvider.jsx";

export default function Contract() {
  useTitle("Contract");
  const { adapter, practice } = useApp();
  const wallet = useWallet();
  const { data, error, loading, reload } = useAsync(async () => { const [info, acc] = await Promise.all([adapter.info(), adapter.accounting()]); return { info, acc }; }, [adapter], { poll: 30000 });
  const i = data?.info, a = data?.acc;
  return (
    <>
      <PageHead eyebrow="On-chain" title="The live contract">Everything below is read straight from the deployed Intelligent Contract through <code>get_info</code> and <code>get_accounting</code>.</PageHead>
      <div className="wrap pagebody stack">
        <div className="grid g2">
          <div className="card"><h3>Deployment</h3>
            <dl className="kv" style={{ gridTemplateColumns: "130px 1fr" }}>
              <dt>Address</dt><dd className="mono" style={{ wordBreak: "break-all" }}>{CONTRACT_ADDRESS} <CopyButton value={CONTRACT_ADDRESS} /></dd>
              <dt>Network</dt><dd>{CHAIN.name} · chain id {CHAIN.id}</dd><dt>RPC</dt><dd className="mono small">{CHAIN.rpcUrl}</dd>
              <dt>Currency</dt><dd>{CHAIN.currency.symbol} (18 decimals)</dd>
              <dt>Explorer</dt><dd><Ext href={LINKS.explorerContract}>View contract</Ext></dd><dt>Source</dt><dd><Ext href={`${LINKS.github}/blob/main/contracts/waymark.py`}>contracts/waymark.py</Ext></dd></dl>
            <div className="row" style={{ marginTop: 16 }}><button className="btn sm" onClick={wallet.connected ? wallet.switchNetwork : wallet.openPicker}>{wallet.connected ? (wallet.onStudionet ? "Wallet is on Studionet ✓" : "Switch wallet to Studionet") : "Connect wallet"}</button></div>
            {practice && <div className="notice warn small" style={{ marginTop: 14 }}><div>Practice mode shows a simulated ledger, not the deployed contract.</div></div>}
          </div>
          <div className="card"><h3>Solvency</h3>
            {loading ? <Loading /> : error ? <ErrorBox error={error} onRetry={reload} /> : (<>
              <div className="row" style={{ marginBottom: 14 }}><span className={`chip ${a.solvent ? "ok" : "bad"}`}><i />{a.solvent ? "Balance covers every liability" : "Shortfall detected"}</span></div>
              <dl className="kv" style={{ gridTemplateColumns: "180px 1fr" }}>
                <dt>Withdrawable credits</dt><dd>{fmtGen(a.total_credits, 6)} GEN</dd><dt>Locked budgets</dt><dd>{fmtGen(a.total_locked_budgets, 6)} GEN</dd><dt>Locked stakes</dt><dd>{fmtGen(a.total_locked_stakes, 6)} GEN</dd>
                <dt>Accounted liabilities</dt><dd><b>{fmtGen(a.accounted_liabilities, 6)} GEN</b></dd><dt>Contract balance</dt><dd><b>{fmtGen(a.contract_balance, 6)} GEN</b></dd><dt>Unallocated</dt><dd>{fmtGen(a.unallocated_balance, 6)} GEN</dd></dl>
            </>)}
          </div>
        </div>
        <div className="card"><h3>Parameters</h3>
          {i ? (<dl className="kv" style={{ gridTemplateColumns: "230px 1fr" }}>
            <dt>Name · version</dt><dd>{i.name} · {i.version}</dd><dt>Minimum budget / stake</dt><dd>{fmtGen(i.min_budget_wei)} / {fmtGen(i.min_stake_wei)} GEN</dd>
            <dt>Max claims per bounty / hunter</dt><dd>{Number(i.max_claims_limit)} / {Number(i.max_claims_per_hunter)}</dd><dt>Max brief / report size</dt><dd>{Number(i.max_brief_bytes).toLocaleString()} / {Number(i.max_report_bytes).toLocaleString()} bytes</dd>
            <dt>Minimum AI confidence</dt><dd>{Number(i.minimum_confidence)}</dd><dt>Minimum window</dt><dd>{fmtDuration(i.min_window_seconds)}</dd><dt>Review window after reveals</dt><dd>{fmtDuration(i.review_window_seconds)}</dd>
            <dt>Review calls per claim</dt><dd>{Number(i.max_review_calls_per_claim)} (semantic assessments: {Number(i.max_semantic_assessments_per_claim)}, unreachable: {Number(i.max_unreachable_per_claim)})</dd>
            <dt>Retry cooldown</dt><dd>{fmtDuration(i.retry_cooldown_seconds)} doubling up to {fmtDuration(i.max_retry_cooldown_seconds)}</dd><dt>Duplicate forfeit</dt><dd>{Number(i.duplicate_forfeit_bps) / 100}% of the stake</dd></dl>)
            : loading ? <Loading /> : null}
        </div>
        <div className="card"><h3>Verification</h3>
          <p className="muted">The deployed contract was exercised on Studionet by a 122-check live end-to-end run, including an adversarial report that tried to steer the reviewer, a same-problem duplicate, a hash mismatch, a lapse and a full settlement with a solvency check at the end. The reports and runner are in the repository.</p>
          <div className="row"><Ext href={`${LINKS.github}/tree/main/reports`}>Live reports</Ext><Ext href={`${LINKS.github}/blob/main/docs/DEPLOYMENT.md`}>Deployment notes</Ext><Ext href={LINKS.explorerContract}>Explorer</Ext></div>
        </div>
      </div>
    </>
  );
}
