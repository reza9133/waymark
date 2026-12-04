import { Link } from "react-router-dom";
import { Mark } from "../components/Brand.jsx";
import { useTitle } from "../lib/hooks.js";
export default function NotFound() {
  useTitle("Not found");
  return (
    <div className="wrap center" style={{ padding: "110px 24px" }}>
      <div style={{ display: "grid", placeItems: "center", marginBottom: 20 }}><Mark size={84} /></div>
      <h1 style={{ fontSize: "2.4rem" }}>This trail leads nowhere</h1>
      <p className="lead" style={{ margin: "0 auto 26px" }}>The page you are looking for has no waymark.</p>
      <div className="row" style={{ justifyContent: "center" }}><Link className="btn" to="/">Back home</Link><Link className="btn ghost" to="/bounties">Browse bounties</Link></div>
    </div>
  );
}
