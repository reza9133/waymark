import { lazy, Suspense, useEffect, useState } from "react";
import { Link, NavLink, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { Brand, GenLayerBadge } from "./components/Brand.jsx";
import { NetworkBar, PracticeBar, SwitchNetworkModal, WalletButton, WalletPicker } from "./components/WalletUI.jsx";
import { CopyButton } from "./components/ui.jsx";
import { PageLoader } from "./components/Spinners.jsx";
import { CONTRACT_ADDRESS, LINKS } from "./config.js";
import { useApp } from "./lib/app.jsx";
import "./styles/components.css";

const Home = lazy(() => import("./pages/Home.jsx"));
const Bounties = lazy(() => import("./pages/Bounties.jsx"));
const BountyDetail = lazy(() => import("./pages/BountyDetail.jsx"));
const Hunt = lazy(() => import("./pages/Hunt.jsx"));
const Sponsor = lazy(() => import("./pages/Sponsor.jsx"));
const Account = lazy(() => import("./pages/Account.jsx"));
const Contract = lazy(() => import("./pages/Contract.jsx"));
const Docs = lazy(() => import("./pages/Docs.jsx"));
const Demo = lazy(() => import("./pages/Demo.jsx"));
const NotFound = lazy(() => import("./pages/NotFound.jsx"));

function ScrollTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => { if (!hash) window.scrollTo({ top: 0, behavior: "instant" }); }, [pathname, hash]);
  return null;
}

const NAV = [["/bounties", "Bounties"], ["/hunt", "Hunt"], ["/sponsor", "Sponsor"], ["/account", "Account"], ["/docs", "Docs"], ["/demo", "Demo"], ["/contract", "Contract"]];

function Layout() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  return (
    <>
      <PracticeBar />
      <NetworkBar />
      <header className="topbar">
        <div className="wrap">
          <Brand />
          <nav className={`nav ${open ? "open" : ""}`} aria-label="Main">
            {NAV.map(([to, label]) => <NavLink key={to} to={to} className={({ isActive }) => (isActive ? "active" : "")}>{label}</NavLink>)}
            <div className="wallet-slot-m"><WalletButton /></div>
          </nav>
          <div className="wallet-slot" style={{ marginLeft: "auto" }}><WalletButton /></div>
          <button className="menu-btn" onClick={() => setOpen((o) => !o)} aria-label="Menu" aria-expanded={open}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d={open ? "M6 6l12 12M18 6 6 18" : "M4 7h16M4 12h16M4 17h16"} /></svg>
          </button>
        </div>
      </header>
      <main><Suspense fallback={<PageLoader />}><Outlet /></Suspense></main>
      <Footer />
      <WalletPicker />
      <SwitchNetworkModal />
    </>
  );
}

function Footer() {
  const { practice, setPractice } = useApp();
  return (
    <footer className="footer">
      <div className="wrap">
        <div className="grid footgrid">
          <div>
            <Brand tagline={false} />
            <p style={{ marginTop: 16, maxWidth: "38ch", fontSize: ".93rem" }}>First-finder bounties with semantic deduplication, judged by GenLayer's validators. The first hunter to report a real problem gets paid.</p>
            <GenLayerBadge />
          </div>
          <div><h5>App</h5><ul><li><Link to="/bounties">Bounties</Link></li><li><Link to="/hunt">Hunt</Link></li><li><Link to="/sponsor">Sponsor</Link></li><li><Link to="/account">Account</Link></li></ul></div>
          <div><h5>Learn</h5><ul><li><Link to="/docs">Documentation</Link></li><li><Link to="/docs/api">Contract API</Link></li><li><Link to="/demo">Video demo</Link></li><li><Link to="/contract">Live contract</Link></li></ul></div>
          <div><h5>Links</h5><ul>
            <li><a href={LINKS.github} target="_blank" rel="noreferrer">GitHub ↗</a></li>
            <li><a href={LINKS.twitter} target="_blank" rel="noreferrer">X (Twitter) ↗</a></li>
            <li><a href={LINKS.explorerContract} target="_blank" rel="noreferrer">Explorer ↗</a></li>
            <li><a href={LINKS.genlayerDocs} target="_blank" rel="noreferrer">GenLayer docs ↗</a></li></ul></div>
        </div>
        <div className="legal">
          <span>Contract <span className="mono">{CONTRACT_ADDRESS}</span> <CopyButton value={CONTRACT_ADDRESS} label="Copy contract address" /> on GenLayer Studionet</span>
          <span>MIT licensed · <button className="linkbtn" style={{ color: "#cfd8ff" }} onClick={() => setPractice(!practice)}>{practice ? "Leave practice mode" : "Try practice mode"}</button></span>
        </div>
        <p className="small" style={{ margin: "18px 0 0", color: "#8f9ac6", maxWidth: "90ch" }}>Studionet is a test network. Waymark records what a bounded validator assessment found; it does not certify that a finding is true in the world, and the AI can be wrong. There is no appeal.</p>
      </div>
    </footer>
  );
}

export default function App() {
  return (
    <>
      <ScrollTop />
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="bounties" element={<Bounties />} />
          <Route path="bounty/:sponsor/:id" element={<BountyDetail />} />
          <Route path="hunt" element={<Hunt />} />
          <Route path="sponsor" element={<Sponsor />} />
          <Route path="account" element={<Account />} />
          <Route path="contract" element={<Contract />} />
          <Route path="docs" element={<Docs />} />
          <Route path="docs/:slug" element={<Docs />} />
          <Route path="demo" element={<Demo />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </>
  );
}
