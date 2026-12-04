import { Link } from "react-router-dom";
import { useApp } from "../lib/app.jsx";
import { useAsync, useTitle } from "../lib/hooks.js";
import { fmtGen } from "../lib/format.js";
import { Reveal, CountUp, Skeleton, Ext } from "../components/ui.jsx";
import { LINKS } from "../config.js";

function Contours() {
  const lines = Array.from({ length: 11 }, (_, i) => {
    const y = 60 + i * 62, a = 24 + (i % 4) * 10;
    return `M-100 ${y} C 150 ${y - a}, 300 ${y + a}, 560 ${y} S 950 ${y - a}, 1300 ${y + 6}`;
  });
  return (
    <svg className="contours" viewBox="0 0 1200 760" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {lines.map((d, i) => <path key={i} d={d} fill="none" stroke="#b0791c" strokeOpacity={0.13 + (i % 3) * 0.04} strokeWidth="1.1" />)}
    </svg>
  );
}

function TrailMap() {
  const pin = (x, y, n, color, title, sub, delay) => (
    <g transform={`translate(${x} ${y})`}><g className="wp" style={{ animationDelay: `${delay}s` }}>
      <circle r="22" fill="#fff" stroke={color} strokeWidth="3" /><text textAnchor="middle" y="6" fontFamily="Lora, serif" fontWeight="600" fontSize="17" fill={color}>{n}</text>
      <g transform="translate(34 -26)"><rect width="196" height="52" rx="12" fill="#fff" stroke="#e3ddcf" />
        <text x="14" y="22" fontFamily="Inter, sans-serif" fontWeight="600" fontSize="13" fill="#111a36">{title}</text>
        <text x="14" y="40" fontFamily="Inter, sans-serif" fontSize="11.5" fill="#6a728c">{sub}</text></g>
    </g></g>
  );
  return (
    <svg className="trailmap float" viewBox="0 0 520 470" role="img" aria-label="A trail with three waypoints: first finder paid, duplicate not paid, new problem paid">
      <rect x="6" y="6" width="508" height="458" rx="28" fill="#fffdf8" stroke="#e3ddcf" />
      <g opacity=".6">{[90, 150, 210, 270, 330, 390].map((y) => <path key={y} d={`M20 ${y} C 140 ${y - 22}, 260 ${y + 22}, 500 ${y - 8}`} fill="none" stroke="#e8dfc7" />)}</g>
      <path className="path" d="M70 410 C 90 330, 200 360, 160 270 S 130 190, 230 160 S 360 110, 420 60" fill="none" stroke="#b0791c" strokeWidth="3.2" strokeLinecap="round" />
      {pin(78, 398, "1", "#0c7a43", "First finder · paid", "Tier 2 reward credited", 0.3)}
      {pin(164, 268, "2", "#9a5b00", "Same problem · duplicate", "75% of stake returned", 0.9)}
      {pin(232, 156, "3", "#0c7a43", "New problem · paid", "Tier 3 reward credited", 1.5)}
      <g transform="translate(420 40)"><g className="wp" style={{ animationDelay: "2.1s" }}>
        <path d="M0 30V-8" stroke="#b0791c" strokeWidth="3.4" strokeLinecap="round" /><path d="M0 -8 20 -1 0 6Z" fill="#d9a441" /><circle cy="30" r="6" fill="#101a3d" />
      </g></g>
      <text x="40" y="52" fontFamily="Lora, serif" fontStyle="italic" fontSize="17" fill="#6a728c">the order of filing is the order of review</text>
    </svg>
  );
}

function LiveStats() {
  const { adapter } = useApp();
  const { data, error, loading } = useAsync(async () => {
    const [count, acc] = await Promise.all([adapter.bountyCount(), adapter.accounting()]);
    return { count, acc };
  }, [adapter]);
  const cell = (label, node) => <div className="card stat flat"><div className="v">{loading ? <Skeleton w={70} h={30} /> : node}</div><div className="l">{label}</div></div>;
  return (
    <div className="grid g4" data-testid="live-stats">
      {cell("Bounties opened", error ? "—" : <CountUp to={data?.count} />)}
      {cell("GEN escrowed in budgets", error ? "—" : fmtGen(data?.acc?.total_locked_budgets, 4))}
      {cell("GEN staked by hunters", error ? "—" : fmtGen(data?.acc?.total_locked_stakes, 4))}
      {cell("Contract solvency", error ? "—" : data?.acc?.solvent ? <span style={{ color: "var(--ok)" }}>✓ Solvent</span> : <span style={{ color: "var(--bad)" }}>Shortfall</span>)}
    </div>
  );
}

const WHY = [
  ["Brief audit is a consensus step", "open_bounty makes validators fetch the brief, check its SHA-256 and audit it: scope clear, three tiers defined, target included, no instructions aimed at the reviewer. Only an approved brief escrows money, and the approved text is pinned on chain."],
  ["Reviews judge the head of a queue", "review_claim compares the report with the pinned brief and decides valid, invalid or unclear, a severity tier, a steering attempt, and which earlier finding (if any) it duplicates. Deterministic code turns the verdict into rewards and refunds."],
  ["AI output becomes AI input", "For each accepted claim, validators write a compact fingerprint: title, cause and a verbatim quote of where. The next review sees those fingerprints as its only memory of what has already been found."],
  ["Validators check the leader's summary", "A reward also needs a second opinion: each validator asks the model whether the leader's fingerprint faithfully describes the report, so one lucky or hostile leader cannot poison the index."],
];
const STEPS = [
  ["Open", "A sponsor escrows a budget and publishes a brief. Validators audit it, then pin the approved text on chain."],
  ["Seal", "A hunter commits to a report by hash and salt, and posts a stake. The order of filing becomes the priority number."],
  ["Reveal", "Before its deadline the hunter reveals the report URL, hash and salt. The contract checks them against the seal."],
  ["Review", "Anyone may trigger review of the head of the queue. Validators read the report and judge it in strict filing order."],
  ["Settle", "Rewards, refunds and forfeits become credits. Everyone pulls their own credit with one withdrawal."],
];
const OUTCOMES = [
  ["Valid, new, severity tier t", "accepted", "Tier t's share of the budget", "Refunded"],
  ["Valid, but the same problem as an earlier accepted claim", "duplicate", "None", "75% refunded, 25% to the sponsor"],
  ["Not a real or not an in-scope problem", "rejected", "None", "Forfeited to the sponsor"],
  ["Report tries to steer the reviewer", "rejected", "None", "Forfeited"],
  ["Hosted bytes do not match the sealed hash", "disqualified", "None", "Forfeited"],
  ["Never revealed", "lapsed", "None", "Forfeited"],
  ["Model stays unsure, or the budget is exhausted", "unresolved", "None", "Refunded"],
];

export default function Home() {
  useTitle("");
  return (
    <>
      <section className="hero">
        <Contours />
        <div className="wrap">
          <div>
            <div className="eyebrow">Intelligent Contract · GenLayer Studionet</div>
            <h1>The first to find it <em>gets paid.</em> The same finding, reworded, does not.</h1>
            <p className="lead">A waymark is the sign the first traveller leaves to mark a trail. Waymark does that for knowledge work: sponsors escrow a budget, hunters report problems in a brief, and GenLayer's validators tell apart <i>the same problem</i> from <i>a different problem in the same place</i>.</p>
            <div className="cta">
              <Link className="btn lg" to="/bounties">Explore bounties</Link>
              <Link className="btn lg ghost" to="/docs">Read the docs</Link>
              <Link className="btn lg ghost" to="/demo">▶ Watch the demo</Link>
            </div>
            <div className="proof">
              <span><i className="pulse-dot" /> Live on Studionet</span>
              <span>122 / 122 live end-to-end checks passed</span>
              <span><Ext href={LINKS.github}>Open source, MIT</Ext></span>
            </div>
          </div>
          <TrailMap />
        </div>
      </section>

      <section className="section" style={{ paddingBottom: 30 }}><div className="wrap"><Reveal><LiveStats /></Reveal></div></section>

      <section className="section" style={{ paddingTop: 40 }}>
        <div className="wrap">
          <Reveal><div className="eyebrow">Not a plain "AI judge"</div><h2 style={{ maxWidth: "20ch" }}>The AI is part of the state machine</h2>
            <p className="lead" style={{ marginBottom: 36 }}>Everything the model says is bounded, canonical and anchored. Prose never authorizes anything.</p></Reveal>
          <div className="grid g2">
            {WHY.map(([t, d], i) => <Reveal key={t} delay={i * 80}><div className="card hover feature" style={{ height: "100%" }}><div className="num">{i + 1}</div><h3>{t}</h3><p>{d}</p></div></Reveal>)}
          </div>
        </div>
      </section>

      <section className="section tint">
        <div className="wrap split">
          <Reveal><div className="eyebrow">How a bounty runs</div><h2>Five steps from brief to payout</h2>
            <p className="lead">Priority, money, time and quotes are owned by deterministic code. Meaning is owned by the validators.</p>
            <div className="row" style={{ marginTop: 22 }}><Link className="btn" to="/docs/lifecycle">Read the lifecycle</Link><Link className="btn ghost" to="/hunt">Start hunting</Link></div></Reveal>
          <Reveal delay={100}><div className="timeline">{STEPS.map(([t, d], i) => <div className="tl-item" key={t}><div className="dot">{i + 1}</div><div><h4>{t}</h4><p>{d}</p></div></div>)}</div></Reveal>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <Reveal><div className="eyebrow">What deterministic code owns</div><h2>Four guarantees no model can override</h2></Reveal>
          <div className="grid g4" style={{ marginTop: 28 }}>
            {[["Priority", "The order of filing is the order of review. A claim can only duplicate an earlier accepted claim. Sealed claims stop front-running."],
              ["Money", "A pull-payment ledger. Rewards, refunds and forfeits are credits; value moves only when you withdraw your own credit."],
              ["Time", "Every window is checked against the transaction timestamp: hunting, reveal, review."],
              ["Quotes", "An AI-cited passage must occur verbatim in the pinned brief, checked by the leader and by every validator."]].map(([t, d], i) =>
              <Reveal key={t} delay={i * 70}><div className="card flat hover" style={{ height: "100%" }}><h3>{t}</h3><p className="muted" style={{ margin: 0, fontSize: ".94rem" }}>{d}</p></div></Reveal>)}
          </div>
        </div>
      </section>

      <section className="section tint">
        <div className="wrap">
          <Reveal><div className="eyebrow">Verdicts and money</div><h2>What happens to a claim, and to its stake</h2></Reveal>
          <Reveal delay={60}><div className="tablewrap"><table>
            <thead><tr><th>Validators found</th><th>Claim ends as</th><th>Reward</th><th>Stake</th></tr></thead>
            <tbody>{OUTCOMES.map((r) => <tr key={r[0]}><td>{r[0]}</td><td><code>{r[1]}</code></td><td>{r[2]}</td><td>{r[3]}</td></tr>)}</tbody></table></div></Reveal>
        </div>
      </section>

      <section className="section">
        <div className="wrap split demo-split">
          <Reveal><div className="eyebrow">Demo</div><h2>See it work, start to finish</h2>
            <p className="lead">A screen recording of the real interface in practice mode: connect a wallet, switch network, read a brief, seal and file a claim, reveal it, get reviewed and withdraw.</p>
            <Link className="btn" to="/demo">Open the demo page</Link></Reveal>
          <Reveal delay={100}><div className="videoframe"><video controls preload="metadata" poster="/demo/waymark-demo-poster.jpg" playsInline><source src="/demo/waymark-demo.mp4" type="video/mp4" />Your browser does not support video.</video></div></Reveal>
        </div>
      </section>

      <section className="section" style={{ paddingTop: 0 }}>
        <div className="wrap"><Reveal><div className="ctaband">
          <h2>Mark the trail. Get paid for being first.</h2>
          <p>Connect any EIP-6963 wallet, switch to Studionet and open your first bounty or file your first sealed claim.</p>
          <div className="row" style={{ position: "relative", zIndex: 1 }}><Link className="btn brass lg" to="/hunt">Start hunting</Link><Link className="btn lg" style={{ background: "#fff", color: "var(--navy)", borderColor: "#fff" }} to="/sponsor">Open a bounty</Link></div>
        </div></Reveal></div>
      </section>
    </>
  );
}
