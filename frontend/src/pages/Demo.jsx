import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { PageHead } from "../components/ui.jsx";
import DemoPlayer from "../components/DemoPlayer.jsx";
import { useApp } from "../lib/app.jsx";
import { useTitle } from "../lib/hooks.js";

const FALLBACK = [
  [0, "Introduction", "What Waymark is and the problem it solves."],
  [21, "Connect a wallet", "EIP-6963 discovery lists every installed wallet."],
  [31, "Switch to GenLayer Studionet", "A wrong-network wallet gets a clear prompt and a one-click switch."],
  [58, "Read a bounty", "Brief, claims queue in filing order, and the findings index."],
  [103, "Write and seal a report", "The report hash and a salted commitment are computed in your browser."],
  [152, "Stake and file", "Deposit credit, then file. The order of filing is the priority number."],
  [188, "Reveal", "Host the report and reveal URL, hash and salt against the commitment."],
  [220, "AI review", "Validators judge the head of the queue and the contract pays out."],
  [265, "Withdraw and disconnect", "Pull your credit, then disconnect the wallet."],
];

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export default function Demo() {
  useTitle("Video demo");
  const { practice, setPractice } = useApp();
  const ref = useRef(null);
  const [chapters, setChapters] = useState(FALLBACK);
  const [now, setNow] = useState(0);

  useEffect(() => {
    fetch("/demo/waymark-demo-chapters.json").then((r) => (r.ok ? r.json() : Promise.reject())).then((j) => Array.isArray(j) && j.length && setChapters(j)).catch(() => {});
  }, []);
  const active = chapters.reduce((a, c, i) => (now >= c[0] ? i : a), 0);
  const seek = (t) => ref.current?.seek(t);

  return (
    <>
      <PageHead eyebrow="Video demo" title="Waymark, start to finish">A screen recording of the real interface, start to finish: connect a wallet, switch network, read a bounty, seal and file a claim, reveal it, get reviewed, withdraw and disconnect.</PageHead>
      <div className="wrap pagebody">
        <div className="demo-grid">
          <div>
            <DemoPlayer ref={ref} onTime={setNow} />
            <div className="notice warn small" style={{ marginTop: 16 }}>
              <div><b>Recorded in practice mode.</b> The video uses the simulated ledger and a demo wallet so that no real transactions are needed. The wallet connection, network switch and every screen are the real application; verdicts come from a keyword simulation, not GenLayer validators.</div>
            </div>
          </div>
          <aside className="card flat" style={{ padding: 18 }}>
            <h4 style={{ marginBottom: 10 }}>Chapters</h4>
            <ol className="chapters">
              {chapters.map(([t, title, desc], i) => (
                <li key={title}><button className={i === active ? "on" : ""} onClick={() => seek(t)}><span className="mono">{fmt(t)}</span><span><b>{title}</b><small>{desc}</small></span></button></li>
              ))}
            </ol>
          </aside>
        </div>
        <div className="row" style={{ marginTop: 34 }}>
          <button className="btn" onClick={() => (practice ? window.location.assign("/bounties") : setPractice(true))}>{practice ? "Open bounties in practice mode" : "Try it yourself in practice mode"}</button>
          <Link className="btn ghost" to="/docs/quickstart">Read the quick start</Link>
        </div>
      </div>
    </>
  );
}
