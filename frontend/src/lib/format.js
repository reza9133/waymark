export const WEI = 10n ** 18n;

export function toBig(v) {
  if (typeof v === "bigint") return v;
  if (v === null || v === undefined || v === "") return 0n;
  try { return BigInt(v); } catch { return 0n; }
}

/** wei -> "1.2345" GEN (trimmed, max `dp` decimals, never rounds a non-zero value to 0). */
export function fmtGen(wei, dp = 6) {
  const w = toBig(wei);
  const neg = w < 0n;
  const abs = neg ? -w : w;
  const whole = abs / WEI;
  let frac = (abs % WEI).toString().padStart(18, "0");
  let short = frac.slice(0, dp).replace(/0+$/, "");
  if (!short && abs > 0n && whole === 0n) {
    // tiny non-zero amount: show first significant digits
    const m = frac.match(/^0*([1-9]\d{0,1})/);
    short = m ? frac.slice(0, frac.indexOf(m[1]) + m[1].length) : frac.slice(0, dp);
  }
  return (neg ? "-" : "") + whole.toString() + (short ? "." + short : "");
}

/** "0.5" -> wei bigint. Throws on bad input. */
export function parseGen(text) {
  const s = String(text).trim();
  if (!/^\d+(\.\d{1,18})?$/.test(s)) throw new Error("Enter a GEN amount such as 0.01");
  const [w, f = ""] = s.split(".");
  return BigInt(w) * WEI + BigInt(f.padEnd(18, "0"));
}

export const shortAddr = (a, n = 4) => (a ? `${a.slice(0, 2 + n)}…${a.slice(-n)}` : "—");
export const shortHash = (h, n = 6) => (h ? `${h.slice(0, 2 + n)}…${h.slice(-n)}` : "—");
export const bpsPct = (bps) => `${(Number(bps) / 100).toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1")}%`;
export const nowSec = () => Math.floor(Date.now() / 1000);

export function fmtDate(sec) {
  const n = Number(sec);
  if (!n) return "—";
  return new Date(n * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function fmtDuration(sec) {
  let s = Math.max(0, Math.floor(Number(sec)));
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  const parts = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m && parts.length < 2) parts.push(`${m}m`);
  if (!parts.length) parts.push(`${s}s`);
  return parts.slice(0, 2).join(" ");
}

/** Relative countdown: "in 2h 10m" / "3h ago". */
export function fmtRelative(sec) {
  const diff = Number(sec) - nowSec();
  if (!Number(sec)) return "—";
  return diff >= 0 ? `in ${fmtDuration(diff)}` : `${fmtDuration(-diff)} ago`;
}

export const isAddress = (v) => /^0x[0-9a-fA-F]{40}$/.test(String(v).trim());
export const sameAddr = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** Pull the contract's human message out of any error text the SDK or RPC returns. */
export function contractMessage(err) {
  const raw = typeof err === "string" ? err : [err?.shortMessage, err?.details, err?.message, err?.reason]
    .filter(Boolean).join(" | ");
  const m = raw.match(/\[EXPECTED\]\s*([^"\\\n|]+)/);
  if (m) return m[1].trim();
  if (/user rejected|user denied|rejected the request|4001/i.test(raw) || err?.code === 4001) return "You rejected the request in your wallet.";
  if (/insufficient funds/i.test(raw)) return "Your wallet does not hold enough GEN for the fees and value of this transaction.";
  return raw.split(" | ")[0].slice(0, 400) || "Unknown error";
}
