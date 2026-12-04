import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useApp } from "../lib/app.jsx";
import { useTitle } from "../lib/hooks.js";
import { fmtGen, fmtRelative, shortAddr } from "../lib/format.js";
import { Empty, ErrorBox, PageHead, Skeleton, StatusBadge } from "../components/ui.jsx";
import { BtnSpinner } from "../components/Spinners.jsx";

export function BountyCard({ b }) {
  const used = b.budget_wei ? Number(((b.budget_wei - b.remaining_wei) * 1000n) / b.budget_wei) / 10 : 0;
  return (
    <Link to={`/bounty/${b.sponsor}/${encodeURIComponent(b.bounty_id)}`} className="bcard">
      <div className="card hover">
        <div className="top"><div><h3>{b.title}</h3><span className="mono muted small">{b.bounty_id} · by {shortAddr(b.sponsor)}</span></div><StatusBadge status={b.status} /></div>
        <div className="small muted" style={{ display: "flex", justifyContent: "space-between", margin: "14px 0 6px" }}><span>Budget remaining</span><b style={{ color: "var(--ink)" }}>{fmtGen(b.remaining_wei, 5)} / {fmtGen(b.budget_wei, 5)} GEN</b></div>
        <div className="progress" title={`${used}% of the budget paid out`}><i style={{ width: `${100 - used}%` }} /></div>
        <div className="meta">
          <span>Claims <b>{b.claim_count}/{b.max_claims}</b></span><span>Accepted <b>{b.accepted_count}</b></span>
          <span>Stake <b>{fmtGen(b.stake_wei, 5)} GEN</b></span>
          <span>{b.status === "open" ? <>Hunting ends <b>{fmtRelative(b.hunt_until)}</b></> : <>{b.settlement ? b.settlement.replaceAll("_", " ") : "Closed"}</>}</span>
        </div>
      </div>
    </Link>
  );
}

export default function Bounties() {
  useTitle("Bounties");
  const { adapter } = useApp();
  const [items, setItems] = useState([]);
  const [meta, setMeta] = useState({ total: 0, more: false });
  const [state, setState] = useState({ loading: true, more: false, error: null });
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");

  async function load(offset) {
    setState((s) => ({ ...s, loading: offset === 0, more: offset > 0, error: null }));
    try {
      const r = await adapter.list(offset, 20);
      setItems((cur) => (offset === 0 ? r.entries : [...cur, ...r.entries]));
      setMeta({ total: Number(r.total), more: !!r.has_more });
      setState({ loading: false, more: false, error: null });
    } catch (error) { setState({ loading: false, more: false, error }); }
  }
  useEffect(() => { load(0); /* eslint-disable-next-line */ }, [adapter]);

  const shown = useMemo(() => items.filter((b) => (filter === "all" || b.status === filter) &&
    (!q || `${b.title} ${b.bounty_id} ${b.sponsor}`.toLowerCase().includes(q.toLowerCase()))), [items, filter, q]);

  return (
    <>
      <PageHead eyebrow="Marketplace" title="Bounties">Every bounty below passed the validators' brief audit before a single GEN was escrowed. Read the findings index before you file: it is what the validators will compare you against.</PageHead>
      <div className="wrap pagebody">
        <div className="row" style={{ marginBottom: 22 }}>
          <div className="tabs" style={{ margin: 0, border: 0 }}>{["all", "open", "closed"].map((f) => <button key={f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>{f[0].toUpperCase() + f.slice(1)}</button>)}</div>
          <div className="grow" /><input style={{ maxWidth: 320 }} placeholder="Search title, id or sponsor" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search bounties" />
          <Link className="btn" to="/sponsor">Open a bounty</Link>
        </div>
        {state.error && <ErrorBox error={state.error} onRetry={() => load(0)} />}
        {state.loading ? <div className="grid g2">{[0, 1, 2, 3].map((i) => <div className="card" key={i}><Skeleton w="60%" h={22} /><Skeleton h={10} style={{ marginTop: 22 }} /><Skeleton w="80%" h={12} style={{ marginTop: 18 }} /></div>)}</div>
          : shown.length ? <div className="grid g2" data-testid="bounty-list">{shown.map((b) => <BountyCard key={b.sponsor + b.bounty_id} b={b} />)}</div>
          : !state.error && <Empty title="No bounties here yet" action={<Link className="btn" to="/sponsor" style={{ marginTop: 10 }}>Open the first one</Link>}>{items.length ? "Nothing matches this filter." : "Nobody has opened a bounty on this deployment yet."}</Empty>}
        {meta.more && <div className="center" style={{ marginTop: 26 }}><button className="btn ghost" onClick={() => load(items.length)} disabled={state.more}>{state.more && <BtnSpinner />}Load more</button></div>}
        {!state.loading && <p className="muted small center" style={{ marginTop: 22 }}>{meta.total} bounties on this deployment</p>}
      </div>
    </>
  );
}
