import test from "node:test";
import assert from "node:assert/strict";

// Fake Studionet RPC: answers gen_call by calldata-encoding a dict, exactly like the real node does.
const { abi } = await import("genlayer-js");
const { calldata, transactions } = abi;
const toHex = (u8) => "0x" + Buffer.from(u8).toString("hex");

const BOUNTY = new Map([
  ["bounty_id", "errata-01"], ["sponsor", "0xA2C4A31C03CB6a497D0c0EE369BC6a27193596b7"],
  ["budget_wei", 3000000000000000n], ["tier_bps", [1000n, 3000n, 6000n]], ["status", "open"],
]);
const seen = [];
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  seen.push(body);
  let result;
  if (body.method === "gen_call") {
    const [data] = transactions.deserialize ? [null] : [null];
    const payload = body.params[0].data;
    // payload = rlp([calldata, leaderOnly]); decode via the SDK to learn which method was requested
    const decoded = transactions.decode ? null : null;
    result = { data: toHex(calldata.encode(globalThis.__reply)), status: { code: 0, message: "" } };
  } else if (body.method === "eth_chainId") result = "0xf22f";
  else result = null;
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200, headers: { "content-type": "application/json" } });
};
globalThis.window = undefined;

const { liveAdapter, clearReadCache } = await import("../src/lib/chain.js");

test("dict reads come back as plain objects with bigint amounts", async () => {
  globalThis.__reply = BOUNTY;
  clearReadCache();
  const b = await liveAdapter.brief("0xA2C4A31C03CB6a497D0c0EE369BC6a27193596b7", "errata-01");
  assert.equal(b.bounty_id, "errata-01");
  assert.equal(b.budget_wei, 3000000000000000n);
  assert.deepEqual(b.tier_bps, [1000n, 3000n, 6000n]);
  assert.ok(seen.some((r) => r.method === "gen_call" && r.params[0].to === "0xA2C4A31C03CB6a497D0c0EE369BC6a27193596b7"));
});

test("int reads decode to bigint", async () => {
  globalThis.__reply = 7n;
  clearReadCache();
  assert.equal(await liveAdapter.bountyCount(), 7);
  assert.equal(await liveAdapter.credit("0x1111111111111111111111111111111111111111"), 7n);
});
