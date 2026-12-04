import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { actions } from "../src/lib/actions.js";

const abi = JSON.parse(readFileSync(new URL("../src/lib/waymark.abi.json", import.meta.url)));
const ADDR = "0xA2C4A31C03CB6a497D0c0EE369BC6a27193596b7";

const samples = {
  deposit_credit: actions.depositCredit(10n),
  withdraw_credit: actions.withdrawCredit(),
  open_bounty: actions.openBounty({ bountyId: "b", title: "t", summary: "s", briefUrl: "https://a.com/x", briefHash: "0x" + "0".repeat(64), budgetWei: 1n, stakeWei: 1n, tier1: 1, tier2: 2, tier3: 3, maxClaims: 4, huntUntil: 5, revealWindow: 6 }),
  close_bounty: actions.closeBounty(ADDR, "b"),
  file_claim: actions.fileClaim(ADDR, "b", "0x" + "1".repeat(64)),
  reveal_claim: actions.revealClaim(ADDR, "b", 0, "https://a.com/r", "0x" + "2".repeat(64), "salt".repeat(5)),
  lapse_claim: actions.lapseClaim(ADDR, "b", 0),
  review_claim: actions.reviewClaim(ADDR, "b", 0),
};

test("every write action matches the ABI: name, payable flag, parameter count and types", () => {
  const writes = Object.entries(abi.methods).filter(([, m]) => !m.readonly).map(([n]) => n).sort();
  assert.deepEqual(Object.keys(samples).sort(), writes, "an ABI write has no action builder (or vice versa)");
  for (const [name, a] of Object.entries(samples)) {
    const m = abi.methods[name];
    assert.equal(a.fn, name);
    assert.equal(a.args.length, m.params.length, `${name}: argument count`);
    m.params.forEach(([p, type], i) => {
      const v = a.args[i];
      if (type === "int") assert.equal(typeof v, "bigint", `${name}.${p} must be a BigInt`);
      else assert.equal(typeof v, "string", `${name}.${p} must be a string`);
    });
    assert.equal(a.value > 0n, !!m.payable, `${name}: only payable methods carry value`);
  }
});

test("addresses are sent lowercase", () => {
  assert.equal(actions.fileClaim(ADDR, "b", "0x" + "1".repeat(64)).args[0], ADDR.toLowerCase());
});
