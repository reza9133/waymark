// Client-side mirror of scripts/waymark_tools.py and contracts/waymark.py::_commitment.
// commitment = SHA-256 over length-prefixed UTF-8 fields:
//   ["waymark-claim-v1", "<sponsor-lowercase>:<bounty-id>", "<hunter-lowercase>", reportHash, salt]
// Each field is preceded by its byte length as a 4-byte big-endian integer.
export const COMMITMENT_DOMAIN = "waymark-claim-v1";

const enc = new TextEncoder();
const toHex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

export async function sha256Bytes(bytes) {
  return "0x" + toHex(await crypto.subtle.digest("SHA-256", bytes));
}
export const sha256Text = (text) => sha256Bytes(enc.encode(text));
export const byteLength = (text) => enc.encode(text).length;

export const bountyKey = (sponsor, bountyId) => `${sponsor.toLowerCase()}:${bountyId}`;

export function newSalt() {
  const b = new Uint8Array(20);
  crypto.getRandomValues(b);
  return toHex(b); // 40 hex chars, inside the contract's [A-Za-z0-9_.~-]{16,64}
}

export async function commitment({ sponsor, bountyId, hunter, reportHash, salt }) {
  const fields = [COMMITMENT_DOMAIN, bountyKey(sponsor, bountyId), hunter.toLowerCase(), reportHash, salt];
  const parts = fields.map((f) => enc.encode(f));
  const total = parts.reduce((n, p) => n + 4 + p.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let o = 0;
  for (const p of parts) {
    view.setUint32(o, p.length, false);
    out.set(p, o + 4);
    o += 4 + p.length;
  }
  return sha256Bytes(out);
}

export const isReportOk = (t) => !!t && !!t.trim() && byteLength(t) <= 12000;
export const validId = (v) => /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(v);
export const validHash = (v) => /^0x[0-9a-f]{64}$/.test(v);
export const validSalt = (v) => /^[A-Za-z0-9_.~-]{16,64}$/.test(v);

/** Same public-HTTPS rule the contract applies (contracts/waymark.py::_https_url). Returns an error string or "". */
export function checkHttpsUrl(text) {
  const t = String(text).trim();
  if (!t) return "Enter a URL";
  if (t.length > 512 || /[\u0000-\u0020\u007f]/.test(t)) return "URL is empty, too long, or contains spaces";
  let u;
  try { u = new URL(t); } catch { return "Not a valid URL"; }
  if (u.protocol !== "https:") return "Only https:// URLs are accepted";
  if (u.username || u.password) return "URLs with credentials are refused";
  if (u.port && u.port !== "443") return "Only the default HTTPS port is accepted";
  if (u.hash) return "Remove the #fragment";
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || /\.(localhost|local|internal|test)$/.test(host)) return "Local hosts are refused";
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":")) return "IP-address hosts are refused";
  if (!/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return "Invalid hostname";
  return "";
}

// ---- Local secret vault: a sealed claim is useless without its salt, so keep it on this device.
const VAULT_KEY = "waymark.vault.v1";

export function vaultAll() {
  try { return JSON.parse(localStorage.getItem(VAULT_KEY) || "[]"); } catch { return []; }
}
export function vaultSave(entry) {
  const all = vaultAll().filter((e) => e.commitment !== entry.commitment);
  all.unshift({ ...entry, savedAt: Date.now() });
  try { localStorage.setItem(VAULT_KEY, JSON.stringify(all.slice(0, 200))); } catch { /* storage full or blocked */ }
}
export function vaultFind({ sponsor, bountyId, hunter, commitment: c }) {
  return vaultAll().find((e) =>
    (c ? e.commitment === c : true) &&
    e.sponsor?.toLowerCase() === sponsor?.toLowerCase() && e.bountyId === bountyId &&
    e.hunter?.toLowerCase() === hunter?.toLowerCase());
}
export function vaultPatch(c, patch) {
  const all = vaultAll().map((e) => (e.commitment === c ? { ...e, ...patch } : e));
  try { localStorage.setItem(VAULT_KEY, JSON.stringify(all)); } catch { /* ignore */ }
}
