import "../styles/components.css";

/** Trail spinner: a brass arc chasing round a track while a navy waypoint counter-rotates. */
export function TrailSpinner({ size = 44 }) {
  return (
    <svg className="trail-spinner" width={size} height={size} viewBox="0 0 50 50" role="status" aria-label="Loading">
      <defs>
        <linearGradient id="ts-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f0c567" /><stop offset="1" stopColor="#b0791c" /></linearGradient>
      </defs>
      <circle cx="25" cy="25" r="19" fill="none" stroke="#e8e2d2" strokeWidth="4" />
      <circle className="arc" cx="25" cy="25" r="19" fill="none" stroke="url(#ts-g)" strokeWidth="4" strokeLinecap="round" strokeDasharray="44 120" />
      <g className="orbit"><circle cx="25" cy="25" r="9.5" fill="none" stroke="#101a3d" strokeOpacity=".16" strokeWidth="1" strokeDasharray="2 3" /><circle cx="25" cy="15.5" r="2.6" fill="#101a3d" /></g>
    </svg>
  );
}

/** Five validator nodes exchanging votes around a waymark pennant: shown while consensus runs. */
export function ConsensusSpinner({ size = 132 }) {
  const pts = Array.from({ length: 5 }, (_, k) => {
    const a = (-90 + k * 72) * (Math.PI / 180);
    return [50 + 38 * Math.cos(a), 50 + 38 * Math.sin(a)];
  });
  const star = [0, 2, 4, 1, 3, 0].map((i) => pts[i].map((n) => n.toFixed(1)).join(",")).join(" ");
  return (
    <svg className="consensus" width={size} height={size} viewBox="0 0 100 100" role="status" aria-label="Validators reaching consensus">
      <circle cx="50" cy="50" r="46" fill="none" stroke="#e8e2d2" strokeWidth="1" strokeDasharray="2 4" className="ring" />
      <polyline points={star} fill="none" stroke="#b0791c" strokeOpacity=".55" strokeWidth="1.3" strokeLinejoin="round" strokeDasharray="5 5" className="star" />
      {pts.map(([x, y], i) => (
        <g key={i} className="node" style={{ animationDelay: `${i * 0.28}s` }}>
          <circle cx={x} cy={y} r="9" fill="#fff" stroke="#101a3d" strokeWidth="1.6" />
          <circle cx={x} cy={y} r="3.6" fill="#110fff" />
        </g>
      ))}
      <g className="flag">
        <path d="M50 58V38" stroke="#b0791c" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M50 38 62 42.5 50 47Z" fill="#d9a441" />
        <circle cx="50" cy="58" r="3.6" fill="#101a3d" />
      </g>
    </svg>
  );
}

export function BtnSpinner() { return <span className="btn-spinner" aria-hidden="true" />; }

export function PageLoader({ label = "Loading from Studionet…" }) {
  return (
    <div className="pageloader" role="status">
      <TrailSpinner size={56} />
      <p className="muted small">{label}</p>
    </div>
  );
}
