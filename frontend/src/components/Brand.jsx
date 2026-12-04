import { Link } from "react-router-dom";

/** The Waymark mark: a trail "W" whose middle peak carries the first-finder pennant. */
export function Mark({ size = 40, title = "Waymark" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title}>
      <defs>
        <linearGradient id="wm-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#1f2f6e" /><stop offset="1" stopColor="#0a102b" /></linearGradient>
        <linearGradient id="wm-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f4cd70" /><stop offset="1" stopColor="#b0791c" /></linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="15" fill="url(#wm-bg)" />
      <rect x="3" y="3" width="58" height="58" rx="14" fill="none" stroke="#d9a441" strokeOpacity=".6" strokeWidth="1.4" />
      <path d="M12.5 27.5 22.5 49 32 32 41.5 49 51.5 27.5" fill="none" stroke="#fff" strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M32 32V12.5" stroke="url(#wm-gold)" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M32 12.5 45 17.2 32 22Z" fill="url(#wm-gold)" />
      <circle cx="32" cy="32" r="4.4" fill="url(#wm-gold)" stroke="#fff" strokeWidth="2.2" />
    </svg>
  );
}

export function Brand({ to = "/", tagline = true }) {
  return (
    <Link to={to} className="brand" aria-label="Waymark home">
      <Mark size={42} />
      <span>
        <span className="word">Waymark</span>
        {tagline && <span className="tag">First-finder bounties</span>}
      </span>
    </Link>
  );
}

export function GenLayerBadge({ dark = false }) {
  return (
    <a className="built" href="https://www.genlayer.com" target="_blank" rel="noreferrer" aria-label="Built on GenLayer">
      <span>Built on</span>
      <img src={`/brand/genlayer-logo-${dark ? "black" : "white"}.svg`} alt="GenLayer" />
    </a>
  );
}
