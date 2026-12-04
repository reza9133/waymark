import { useEffect, useRef, useState } from "react";
import { Link, Navigate, NavLink, useLocation, useParams } from "react-router-dom";
import { GROUPS, PAGES } from "../docs/content.jsx";
import { useTitle } from "../lib/hooks.js";
import { LINKS } from "../config.js";

export default function Docs() {
  const { slug = "overview" } = useParams();
  const { hash } = useLocation();
  const idx = PAGES.findIndex((p) => p.slug === slug);
  const page = PAGES[idx];
  useTitle(page ? `${page.title} · Docs` : "Docs");
  const ref = useRef(null);
  const [toc, setToc] = useState([]);

  useEffect(() => {
    const hs = ref.current ? [...ref.current.querySelectorAll("h2[id]")] : [];
    setToc(hs.map((h) => ({ id: h.id, text: h.textContent })));
    if (hash) setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
    else window.scrollTo({ top: 0 });
  }, [slug, hash]);

  if (!page) return <Navigate to="/docs" replace />;
  const prev = PAGES[idx - 1], next = PAGES[idx + 1];
  return (
    <div className="wrap docs">
      <nav className="docnav" aria-label="Documentation">
        {GROUPS.map((g) => (<div key={g}><h6>{g}</h6>{PAGES.filter((p) => p.group === g).map((p) => <NavLink key={p.slug} to={`/docs/${p.slug}`} className={({ isActive }) => (isActive ? "active" : "")}>{p.title}</NavLink>)}</div>))}
      </nav>
      <article className="prose" ref={ref}>
        <div className="eyebrow">{page.group}</div>
        <h1>{page.title}</h1>
        {page.body()}
        <div className="pager">
          {prev ? <Link to={`/docs/${prev.slug}`}><small>← Previous</small>{prev.title}</Link> : <span />}
          {next ? <Link to={`/docs/${next.slug}`} className="next"><small>Next →</small>{next.title}</Link> : <span />}
        </div>
        <p className="small muted" style={{ marginTop: 30 }}>Found a mistake? <a href={`${LINKS.github}/issues`} target="_blank" rel="noreferrer">Open an issue on GitHub</a>.</p>
      </article>
      <aside className="toc">{toc.length > 0 && <><h6>On this page</h6>{toc.map((t) => <a key={t.id} href={`#${t.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(t.id)?.scrollIntoView({ behavior: "smooth" }); history.replaceState(null, "", `#${t.id}`); }}>{t.text}</a>)}</>}</aside>
    </div>
  );
}
