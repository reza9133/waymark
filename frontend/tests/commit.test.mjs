import test from "node:test";
import assert from "node:assert/strict";
import { commitment, sha256Text, checkHttpsUrl, newSalt, validSalt } from "../src/lib/commit.js";
import { fmtGen, parseGen, contractMessage } from "../src/lib/format.js";

// Vector produced by the repository's own scripts/waymark_tools.py (see tests/vectors.json)
import vectors from "./vectors.json" with { type: "json" };

test("commitment matches waymark_tools.py byte for byte", async () => {
  for (const v of vectors) {
    const reportHash = await sha256Text(v.report);
    assert.equal(reportHash, v.report_hash);
    const c = await commitment({ sponsor: v.sponsor, bountyId: v.bounty, hunter: v.hunter, reportHash, salt: v.salt });
    assert.equal(c, v.commitment);
  }
});

test("salts satisfy the contract regex", () => {
  for (let i = 0; i < 50; i++) assert.ok(validSalt(newSalt()));
});

test("https url rules mirror the contract", () => {
  assert.equal(checkHttpsUrl("https://raw.githubusercontent.com/a/b/c/d.md"), "");
  for (const bad of ["http://x.com/a", "https://localhost/a", "https://10.0.0.1/a", "https://u:p@x.com/a", "https://x.com:8443/a", "https://x.com/a#f", "https://x/a", "https://a.test/x"]) {
    assert.notEqual(checkHttpsUrl(bad), "", bad);
  }
});

test("GEN formatting round trips", () => {
  assert.equal(fmtGen(1000000000000000n), "0.001");
  assert.equal(fmtGen(0n), "0");
  assert.equal(fmtGen(2107920819500009294n), "2.10792");
  assert.equal(parseGen("0.003"), 3000000000000000n);
  assert.throws(() => parseGen("abc"));
});

test("contract error messages are extracted", () => {
  assert.equal(contractMessage(new Error('execution reverted: [EXPECTED] Bounty is full"')), "Bounty is full");
  assert.match(contractMessage({ code: 4001, message: "User rejected the request." }), /rejected/);
});
