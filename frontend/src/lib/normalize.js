// genlayer-js decodes calldata dicts as Map and integers as bigint. The UI wants plain objects;
// integers stay bigint so wei amounts never lose precision (use Number() for small counters).
export function normalize(v) {
  if (v instanceof Map) {
    const o = {};
    for (const [k, val] of v.entries()) o[String(k)] = normalize(val);
    return o;
  }
  if (Array.isArray(v)) return v.map(normalize);
  if (v instanceof Uint8Array) return "0x" + Array.from(v, (b) => b.toString(16).padStart(2, "0")).join("");
  if (v && typeof v === "object") {
    const o = {};
    for (const k of Object.keys(v)) o[k] = normalize(v[k]);
    return o;
  }
  return v;
}
export const num = (v) => Number(v ?? 0);
