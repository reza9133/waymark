import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useApp } from "../lib/app.jsx";
import { useAsync, useNow, useTitle } from "../lib/hooks.js";
import { actions } from "../lib/actions.js";
import { bpsPct, fmtDate, fmtDuration, fmtGen, fmtRelative, sameAddr } from "../lib/format.js";
import { Address, CopyButton, Empty, ErrorBox, Loading, StatusBadge, Ext } from "../components/ui.jsx";
import { useTx } from "../components/TxDialog.jsx";
import { useWallet } from "../wallet/WalletProvider.jsx";
import RevealPanel from "../components/RevealPanel.jsx";
import { BtnSpinner } from "../components/Spinners.jsx";

const TIER_NAMES = ["Tier 1 · cosmetic", "Tier 2 · substantive", "Tier 3 · harmful"];
const BAD = new Set(["rejected", "disqualified", "lapsed"]);

function Brief({ sponsor, id }) {
  const { adapter } = useApp();
  const { data, error, loading, reload } = useAsync(() => adapter.brief(sponsor, id), [sponsor, id, adapter]);
  if (loading) return <Loading label="Reading the pinned brief…" />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  return (
    <div className="stack">
      <div className="notice info small"><div>This is the brief <b>exactly as pinned on chain</b> by the audit consensus. Reviews compare reports against this text, never against the sponsor's web host.</div></div>
      <dl className="kv"><dt>Source URL</dt><dd style={{ wordBreak: "break-all" }}><Ext href={data.brief_url}>{data.brief_url}</Ext></dd><dt>SHA-256</dt><dd className="mono" style={{ wordBreak: "break-all" }}>{data.brief_hash} <CopyButton value={data.brief_hash} /></dd></dl>
      <div className="briefdoc" data-testid="brief-text">{data.brief_text}</div>
    </div>
  );
}

function SponsorStanding({ sponsor }) {
  const { adapter } = useApp();
  const { data, loading } = useAsync(() => adapter.standing(sponsor), [sponsor, adapter]);
  if (loading || !data) return null;
  return (
    <div className="card flat"><h4>Sponsor standing</h4>
      <dl className="kv" style={{ gridTemplateColumns: "140px 1fr" }}>
        <dt>Bounties opened</dt><dd>{Number(data.bounties_opened)} ({Number(data.bounties_closed)} closed)</dd>
        <dt>Claims received</dt><dd>{Number(data.claims_received)}</dd>
        <dt>Rewards paid</dt><dd>{fmtGen(data.rewards_paid_wei, 5)} GEN</dd>
        <dt>Forfeits collected</dt><dd>{fmtGen(data.forfeits_collected_wei, 5)} GEN</dd>
      </dl>
      <p className="small muted" style={{ margin: "10px 0 0" }}>A sponsor could claim on their own bounty from another address (a wash claim). Check this record and the findings index before investing effort.</p>
    </div>
  );
}

export default function BountyDetail() {
  const { sponsor, id: rawId } = useParams();
  const id = decodeURIComponent(rawId);
  useTitle(id);
  const { adapter, toast } = useApp();
  const wallet = useWallet();
  const tx = useTx();
  const now = useNow(5000);
  const [tab, setTab] = useState("overview");
  const [reveal, setReveal] = useState(null);
  const [busy, setBusy] = useState("");
  const { data, error, loading, reload, refresh } = useAsync(() => adapter.bundle(sponsor, id), [sponsor, id, adapter], { poll: 20000 });

  if (loading && !data) return <Loading label="Loading bounty bundle…" />;
  if (error) return <div className="wrap pagebody"><ErrorBox error={error} onRetry={reload} title="Could not load this bounty" /><p><Link to="/bounties">← All bounties</Link></p></div>;
  if (!data) return null;
  const { bounty: b, claims, findings } = data;
  const budget = b.budget_wei, rem = b.remaining_wei;
  const open = b.status === "open";
  const head = Number(b.queue_head);
  const settled = head >= Number(b.claim_count);
  const canClose = open && ((settled && (now >= Number(b.hunt_until) || rem === 0n)) || now >= Number(b.review_until) || (Number(b.claim_count) === 0 && sameAddr(wallet.account, b.sponsor)));

  async function act(kind, action, title) {
    setBusy(kind);
    const r = await tx.run(action, { title });
    setBusy("");
    if (r.ok) { toast({ kind: "ok", text: `${title}: done.` }); refresh(); }
  }

  return (
    <>
      <header className="pagehead"><div className="wrap">
        <p className="small" style={{ marginBottom: 10 }}><Link to="/bounties">← Bounties</Link></p>
        <div className="row" style={{ gap: 14, alignItems: "flex-start" }}>
          <div className="grow"><h1 style={{ marginBottom: 6 }}>{b.title}</h1><p className="mono muted small" style={{ margin: 0 }}>{b.bounty_id} · sponsor <Address value={b.sponsor} /></p></div>
          <StatusBadge status={b.status} />
        </div>
        <p style={{ marginTop: 14 }}>{b.summary}</p>
      </div></header>

      <div className="wrap pagebody layout2">
        <div>
          <div className="tabs" role="tablist">
            {[["overview", "Overview"], ["brief", "Brief"], ["claims", `Claims (${b.claim_count})`], ["findings", `Findings index (${findings.length})`]].map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)} role="tab" data-testid={`tab-${k}`}>{l}</button>)}
          </div>

          {tab === "overview" && (
            <div className="stack">
              <div className="grid g3">
                <div className="card stat flat"><div className="v">{fmtGen(rem, 5)}</div><div className="l">GEN remaining of {fmtGen(budget, 5)}</div></div>
                <div className="card stat flat"><div className="v">{Number(b.claim_count)}<span className="muted" style={{ fontSize: "1.1rem" }}>/{Number(b.max_claims)}</span></div><div className="l">Claims filed</div></div>
                <div className="card stat flat"><div className="v">{Number(b.accepted_count)}</div><div className="l">Findings accepted</div></div>
              </div>
              <div className="card"><h3>Rewards by severity</h3>
                {b.tier_bps.map((bps, i) => <div className="tier-row" key={i}><span className="chip">{`T${i + 1}`}</span><span>{TIER_NAMES[i]} · {bpsPct(bps)} of budget</span><b>{fmtGen((budget * BigInt(bps)) / 10000n, 6)} GEN</b></div>)}
                <p className="small muted" style={{ margin: "10px 0 0" }}>A reward is capped by what remains. Stake per claim: <b>{fmtGen(b.stake_wei, 6)} GEN</b>, refunded when accepted; 75% back for a duplicate; forfeited when rejected.</p></div>
              <div className="card"><h3>Schedule</h3>
                <dl className="kv"><dt>Opened</dt><dd>{fmtDate(b.created_at)}</dd><dt>Hunting ends</dt><dd>{fmtDate(b.hunt_until)} <span className="muted">({fmtRelative(b.hunt_until)})</span></dd>
                  <dt>Reveal window</dt><dd>{fmtDuration(b.reveal_window)} after each claim is filed</dd><dt>Reviews until</dt><dd>{fmtDate(b.review_until)}</dd>
                  <dt>AI audit</dt><dd>{b.audit_note} <span className="chip info">confidence {Number(b.audit_confidence)}</span></dd>
                  {b.settlement && <><dt>Settlement</dt><dd>{b.settlement.replaceAll("_", " ")} · paid {fmtGen(b.paid_wei, 6)} · returned {fmtGen(b.returned_wei, 6)} · forfeits {fmtGen(b.forfeited_wei, 6)} GEN</dd></>}</dl></div>
            </div>
          )}

          {tab === "brief" && <Brief sponsor={sponsor} id={id} />}

          {tab === "claims" && (
            claims.length ? (
              <div className="queue" data-testid="claims">
                <div className="notice info small"><div><b>Strict priority.</b> Only the head of the queue (<b>#{Math.min(head + 1, Number(b.claim_count))}</b>) can be reviewed. Everything before it is final, so its findings index can never change under it.</div></div>
                {claims.map((c) => {
                  const mine = sameAddr(wallet.account, c.hunter);
                  const isHead = open && Number(c.seq) === head && (c.status === "filed" || c.status === "revealed");
                  const canReview = open && c.status === "revealed" && Number(c.seq) === head && now >= Number(c.retry_at) && now < Number(b.review_until);
                  const canLapse = open && c.status === "filed" && now >= Number(c.reveal_due);
                  const canReveal = open && c.status === "filed" && mine && now < Number(c.reveal_due);
                  return (
                    <div className={`qitem ${isHead ? "head" : ""} ${c.status === "accepted" ? "accepted" : BAD.has(c.status) ? "bad" : ""}`} key={c.seq}>
                      <div className="qnum">{c.number}</div>
                      <div className="card qbody" style={{ padding: "16px 20px" }}>
                        <div className="row" style={{ justifyContent: "space-between" }}>
                          <div className="row" style={{ gap: 10 }}><StatusBadge status={c.status} />{mine && <span className="chip info">you</span>}{isHead && <span className="chip live info"><i />next to review</span>}</div>
                          {c.status === "accepted" && <b style={{ color: "var(--ok)" }}>+{fmtGen(c.reward_wei, 6)} GEN · tier {Number(c.tier)}</b>}
                        </div>
                        {c.finding_title && <div className="finding"><b>{c.finding_title}</b>{c.finding_cause}{c.finding_locus && <><br /><q>{c.finding_locus}</q></>}</div>}
                        {c.status === "duplicate" && <p className="small" style={{ margin: "10px 0 0" }}>Same problem as finding <b>#{Number(c.duplicate_of)}</b>.</p>}
                        {(c.rationale || c.reason) && <p className="small muted" style={{ margin: "8px 0 0" }}>{c.rationale}{c.reason && <> <code>{c.reason}</code></>}</p>}
                        <div className="meta">
                          <span>Hunter <Address value={c.hunter} /></span><span>Filed {fmtDate(c.filed_at)}</span>
                          {c.status === "filed" && <span>Reveal due <b>{fmtRelative(c.reveal_due)}</b></span>}
                          {c.report_url && <span><Ext href={c.report_url}>Report</Ext></span>}
                          {Number(c.confidence) > 0 && <span>Confidence {Number(c.confidence)}</span>}
                        </div>
                        {(canReview || canLapse || canReveal) && (
                          <div className="row" style={{ marginTop: 14 }}>
                            {canReveal && <button className="btn sm" onClick={() => setReveal(reveal === c.seq ? null : c.seq)}>Reveal this claim</button>}
                            {canReview && <button className="btn sm" disabled={!!busy} data-testid={`review-${c.seq}`} onClick={() => act("review", actions.reviewClaim(sponsor, id, c.seq), `Review claim #${c.number}`)}>{busy === "review" && <BtnSpinner />}Review claim #{c.number}</button>}
                            {canLapse && <button className="btn sm ghost" disabled={!!busy} onClick={() => act("lapse", actions.lapseClaim(sponsor, id, c.seq), `Lapse claim #${c.number}`)}>Lapse (forfeit stake)</button>}
                          </div>
                        )}
                        {reveal === c.seq && <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid var(--line-2)" }}><RevealPanel sponsor={sponsor} bountyId={id} claim={c} onDone={() => { setReveal(null); refresh(); }} /></div>}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : <Empty title="No claims yet" action={open && <Link className="btn" style={{ marginTop: 10 }} to={`/hunt?sponsor=${sponsor}&id=${encodeURIComponent(id)}`}>Be the first finder</Link>}>The first sealed claim gets priority number 1.</Empty>
          )}

          {tab === "findings" && (
            findings.length ? (
              <div className="stack" data-testid="findings">
                <div className="notice info small"><div>The <b>AI-maintained findings index</b>: what has already been accepted, in priority order. Validators compare every new report against these fingerprints, so read them before you file.</div></div>
                {findings.map((f) => <div className="card flat" key={f.number}><div className="row" style={{ justifyContent: "space-between" }}><h4 style={{ margin: 0 }}>#{Number(f.number)} · {f.title}</h4><span className="chip ok">tier {Number(f.tier)} · {fmtGen(f.reward_wei, 6)} GEN</span></div>
                  <p style={{ margin: "8px 0" }}>{f.cause}</p><div className="finding" style={{ marginTop: 0 }}><q>{f.locus}</q></div><p className="small muted" style={{ margin: "10px 0 0" }}>Found by <Address value={f.hunter} /></p></div>)}
              </div>
            ) : <Empty title="Nothing accepted yet">Anything real you report first will be recorded here.</Empty>
          )}
        </div>

        <aside className="stack sticky">
          <div className="card">
            <h4>{open ? "Take part" : "This bounty is closed"}</h4>
            {open ? (<>
              <p className="small muted">{now < Number(b.hunt_until) && rem > 0n ? `Hunting is open ${fmtRelative(b.hunt_until)}.` : "Hunting has ended; reveals and reviews continue."}</p>
              {now < Number(b.hunt_until) && rem > 0n && Number(b.claim_count) < Number(b.max_claims) &&
                <Link className="btn" style={{ width: "100%" }} to={`/hunt?sponsor=${sponsor}&id=${encodeURIComponent(id)}`} data-testid="file-claim-link">File a claim</Link>}
              {canClose && <button className="btn ghost" style={{ width: "100%", marginTop: 10 }} disabled={!!busy} onClick={() => act("close", actions.closeBounty(sponsor, id), "Close bounty")}>{busy === "close" && <BtnSpinner />}Close and settle</button>}
              {!canClose && <p className="small muted" style={{ margin: "12px 0 0" }}>Anyone can close once the queue is settled and hunting is over; unspent budget returns to the sponsor.</p>}
            </>) : <p className="small muted">Unspent budget was returned to the sponsor as credit. Winners pull their credit on the <Link to="/account">Account</Link> page.</p>}
          </div>
          <SponsorStanding sponsor={b.sponsor} />
        </aside>
      </div>
    </>
  );
}
