// Argument builders: one per contract write, in the exact parameter order of artifacts/waymark.abi.json.
// Integers are BigInt because GenLayer calldata distinguishes ints from floats.
const lc = (a) => String(a).trim().toLowerCase();

export const actions = {
  depositCredit: (valueWei) => ({ fn: "deposit_credit", args: [], value: valueWei }),
  withdrawCredit: () => ({ fn: "withdraw_credit", args: [], value: 0n }),
  openBounty: (p) => ({
    fn: "open_bounty",
    args: [
      p.bountyId, p.title, p.summary, p.briefUrl, p.briefHash,
      BigInt(p.budgetWei), BigInt(p.stakeWei),
      BigInt(p.tier1), BigInt(p.tier2), BigInt(p.tier3),
      BigInt(p.maxClaims), BigInt(p.huntUntil), BigInt(p.revealWindow),
    ],
    value: 0n,
  }),
  closeBounty: (sponsor, id) => ({ fn: "close_bounty", args: [lc(sponsor), id], value: 0n }),
  fileClaim: (sponsor, id, commitment) => ({ fn: "file_claim", args: [lc(sponsor), id, commitment], value: 0n }),
  revealClaim: (sponsor, id, seq, url, hash, salt) => ({
    fn: "reveal_claim", args: [lc(sponsor), id, BigInt(seq), url, hash, salt], value: 0n,
  }),
  lapseClaim: (sponsor, id, seq) => ({ fn: "lapse_claim", args: [lc(sponsor), id, BigInt(seq)], value: 0n }),
  reviewClaim: (sponsor, id, seq) => ({ fn: "review_claim", args: [lc(sponsor), id, BigInt(seq)], value: 0n }),
};

// Human wording for the transaction dialog.
export const ACTION_LABEL = {
  deposit_credit: "Deposit GEN as credit",
  withdraw_credit: "Withdraw credit",
  open_bounty: "Open bounty (AI audit of the brief)",
  close_bounty: "Close bounty",
  file_claim: "File sealed claim",
  reveal_claim: "Reveal claim",
  lapse_claim: "Lapse unrevealed claim",
  review_claim: "Review claim (AI validators)",
};

// Writes that run a non-deterministic AI step and therefore take validators noticeably longer.
export const AI_WRITES = new Set(["open_bounty", "review_claim"]);
