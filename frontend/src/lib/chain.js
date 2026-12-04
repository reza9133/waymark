// Live adapter: talks to Studionet through genlayer-js. The SDK is loaded lazily so the landing
// page stays light. Reads need no wallet; writes are signed by the EIP-6963 provider the user chose.
import { CONTRACT_ADDRESS, CHAIN } from "../config.js";
import { normalize } from "./normalize.js";

let sdkPromise;
const sdk = () => (sdkPromise ??= Promise.all([import("genlayer-js"), import("genlayer-js/chains")])
  .then(([core, chains]) => ({ ...core, studionet: chains.studionet })));

let readClientPromise;
const readClient = () => (readClientPromise ??= sdk().then((s) => s.createClient({ chain: s.studionet })));

// Studionet allows ~60 requests/min per IP: cache briefly and share in-flight requests.
const cache = new Map();
const TTL = 8000;
function cached(key, fn, ttl = TTL) {
  const hit = cache.get(key);
  const now = Date.now();
  if (hit && now - hit.at < ttl) return hit.promise;
  const promise = fn().catch((e) => { cache.delete(key); throw e; });
  cache.set(key, { at: now, promise });
  return promise;
}
export const clearReadCache = () => cache.clear();

async function view(functionName, args = []) {
  const key = functionName + JSON.stringify(args, (_, v) => (typeof v === "bigint" ? v.toString() : v));
  return cached(key, async () => {
    const client = await readClient();
    const out = await client.readContract({ address: CONTRACT_ADDRESS, functionName, args, jsonSafeReturn: false });
    return normalize(out);
  });
}

const DECIDED = new Set(["ACCEPTED", "FINALIZED", "UNDETERMINED", "CANCELED", "LEADER_TIMEOUT", "VALIDATORS_TIMEOUT"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lc = (a) => String(a).trim().toLowerCase();

async function traceMessage(client, hash) {
  try {
    const trace = await client.debugTraceTransaction({ hash });
    const blob = JSON.stringify(trace, (_, v) => (typeof v === "bigint" ? v.toString() : v));
    let m = blob.match(/\[EXPECTED\]\s*([^"\\]+)/);
    if (m) return m[1].trim();
    const hex = typeof trace?.return_data === "string" ? trace.return_data.replace(/^0x/, "") : "";
    if (hex && /^[0-9a-f]+$/i.test(hex) && hex.length % 2 === 0) {
      const text = new TextDecoder().decode(Uint8Array.from(hex.match(/../g).map((h) => parseInt(h, 16))));
      m = text.match(/\[EXPECTED\]\s*([^\u0000-\u001f]+)/);
      if (m) return m[1].trim();
    }
  } catch { /* trace is best-effort and Studio-only */ }
  return "";
}

export const liveAdapter = {
  mode: "live",
  info: () => view("get_info"),
  accounting: () => view("get_accounting"),
  bountyCount: async () => Number(await view("get_bounty_count")),
  list: (offset = 0, limit = 20) => view("list_bounties", [BigInt(offset), BigInt(limit)]),
  bundle: (sponsor, id) => view("get_bounty_bundle", [lc(sponsor), id]),
  brief: (sponsor, id) => view("get_brief", [lc(sponsor), id]),
  standing: (owner) => view("get_standing", [lc(owner)]),
  credit: async (owner) => BigInt(await view("get_available_credit", [lc(owner)])),

  /**
   * Sign and send one write, then follow it to a consensus decision.
   * onStage({stage, status?, hash?, message?}) drives the transaction dialog.
   */
  async write({ wallet, fn, args, value = 0n }, onStage = () => {}, signal) {
    const s = await sdk();
    const client = s.createClient({ chain: s.studionet, account: lc(wallet.address), provider: wallet.provider });
    try {
      onStage({ stage: "estimating" });
      // Studio v0.123 / Consensus v0.6 refuses writes without fees. Ask the network for a fee preset
      // for exactly this call; if the simulation reverts we stop before spending anything.
      let fees;
      try {
        const est = await client.estimateTransactionFeesForWrite({ address: CONTRACT_ADDRESS, functionName: fn, args, value });
        fees = { distribution: est.distribution, messageAllocations: est.messageAllocations, feeValue: est.feeValue };
      } catch (e) {
        const text = [e?.shortMessage, e?.details, e?.message].filter(Boolean).join(" | ");
        if (/\[EXPECTED\]/.test(text)) throw e;
        const est = await client.estimateTransactionFees();
        fees = { distribution: est.distribution, feeValue: est.feeValue };
      }

      onStage({ stage: "wallet" });
      const hash = await client.writeContract({ address: CONTRACT_ADDRESS, functionName: fn, args, value, fees });
      onStage({ stage: "submitted", hash });

      const started = Date.now();
      let tx = null;
      while (Date.now() - started < 25 * 60 * 1000) {
        if (signal?.aborted) throw new Error("Stopped waiting. The transaction may still be processed; check the explorer.");
        try {
          tx = await client.getTransaction({ hash });
          const status = tx?.statusName || tx?.status;
          onStage({ stage: "consensus", hash, status: String(status) });
          if (DECIDED.has(String(status))) break;
        } catch { /* transient RPC error: keep polling */ }
        await sleep(4000);
      }
      if (!tx || !DECIDED.has(String(tx.statusName || tx.status))) {
        throw new Error("Timed out waiting for validators. Check the transaction in the explorer.");
      }
      const ok = s.isSuccessful(tx);
      if (!ok) {
        const reason = (await traceMessage(client, hash)) ||
          `The contract rejected the call (${tx.txExecutionResultName || tx.statusName || "failed"}).`;
        cache.clear();
        return { ok: false, hash, message: reason, status: String(tx.statusName || tx.status) };
      }
      cache.clear();
      return { ok: true, hash, status: String(tx.statusName || tx.status) };
    } catch (e) {
      return { ok: false, hash: undefined, error: e };
    }
  },
};

export const CHAIN_ID_HEX = CHAIN.hexId;
