// Practice-mode adapter: an in-browser model of the Waymark contract's rules with the same view
// shapes as the real contract. Nothing is signed or sent. Verdicts are produced by simple
// keyword heuristics, NOT by GenLayer validators; the UI labels everything as simulated.
import { LIMITS } from "../config.js";
import { commitment, sha256Text } from "./commit.js";

const now = () => Math.floor(Date.now() / 1000);
// Optional global (used when recording the demo) to speed the simulated waits up or down.
const SPEED = Number(globalThis.__WAYMARK_SIM_SPEED) > 0 ? Number(globalThis.__WAYMARK_SIM_SPEED) : 1;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * SPEED));
const lc = (a) => String(a).trim().toLowerCase();
const ZERO = "0x" + "0".repeat(40);

const SPONSOR = "0x7a3f9c2e8d1b4a6f5e0c3b2a1d9e8f7c6b5a4d3e";
const H = ["0x1c5b0a9d7e3f2468b1d0c9a8e7f6051423bd9c8a", "0x2d6c1bae8f40357902e1dab9f8071625 34ce0d9b".replace(" ", ""),
  "0x3e7d2cbf9051468a13f2ebca09182736 45df1eac".replace(" ", ""), "0x4f8e3dc0a162579b24a3fcdb1a2938475 6e02fbd".replace(" ", "")];

const BRIEF_FERRY = `# Errata bounty: Harbor Ferry Handbook, excerpt v1

## Scope
Hunters report errors in the TARGET section below: factual errors and internal contradictions.
Out of scope: opinions about style or tone, layout preferences, requests for new content, and
anything that is not part of the TARGET section. One report must describe exactly one error.

## Severity tiers
- Tier 1: cosmetic error (spelling, punctuation, typography) with no effect on meaning.
- Tier 2: substantive error that could mislead a reader but is unlikely to cause harm.
- Tier 3: error that could cause physical harm or financial loss if the handbook is followed.

## TARGET
Section 1 - Galley. Water boils at 90 degrees Celsius at sea level, so allow ten minutes for pasta.
Section 2 - Capacity. The ferry carries at most 12 passengers on the main deck.
Section 3 - Seating. When the deck is dry, the ferry may carry 20 passengers.
Section 4 - Safety. Every passenger must receive a lifejacket before boarding.
Section 5 - Crew. The crew consists of one captain and two deckhands.
`;

const BRIEF_ALMANAC = `# Errata bounty: Lighthouse Keeper's Almanac, excerpt v1

## Scope
Hunters report factual errors and internal contradictions in the TARGET section below.
Out of scope: style opinions, layout preferences, requests for new content, and anything outside
the TARGET section. One report must describe exactly one error.

## Severity tiers
- Tier 1: cosmetic error (spelling, punctuation) with no effect on meaning.
- Tier 2: substantive error that could mislead a reader but is unlikely to cause harm.
- Tier 3: error that could cause physical harm or financial loss if the almanac is followed.

## TARGET
Entry 1 - Tides. High tide occurs roughly once every 24 hours, so the lamp may be lit once per day.
Entry 2 - Lamp oil. One litre of oil burns for six hours; a full night of twelve hours needs two litres.
Entry 3 - Fog signal. In fog the horn sounds every 30 seconds; the horn must never sound in fog.
Entry 4 - Logbook. The keeper signs the logbook at dusk and at dawn.
`;

function mkBounty(id, title, summary, brief, extra = {}) {
  const t = now();
  const huntUntil = t + 5 * 86400;
  return {
    bounty_id: id, sponsor: SPONSOR, title, summary,
    brief_url: `https://raw.githubusercontent.com/waymark-demo/briefs/main/${id}.md`,
    brief_hash: "0x" + "ab".repeat(32), audit_note: "The bounty seeks factual errors and contradictions in the provided excerpt.",
    audit_confidence: 97, budget_wei: 3000000000000000n, remaining_wei: 3000000000000000n,
    stake_wei: 300000000000000n, tier_bps: [1000, 3000, 6000], max_claims: 16, claim_count: 0, queue_head: 0,
    accepted_count: 0, created_at: t - 2 * 86400, hunt_until: huntUntil, reveal_window: 2 * 86400,
    review_until: huntUntil + 2 * 86400 + LIMITS.reviewWindow, status: "open", settlement: "",
    paid_wei: 0n, forfeited_wei: 0n, returned_wei: 0n, ...extra, _brief: brief, _claims: [],
  };
}

function mkClaim(b, hunter, status, o = {}) {
  const seq = b._claims.length;
  const c = {
    seq, number: seq + 1, hunter, commitment: "0x" + (seq + 1).toString(16).padStart(64, "c"), status, outcome: "",
    filed_at: now() - 86400 + seq * 600, reveal_due: now() + 86400, revealed_at: now() - 86000 + seq * 600,
    report_url: `https://raw.githubusercontent.com/waymark-demo/reports/main/${b.bounty_id}-${seq + 1}.md`,
    report_hash: "0x" + (seq + 1).toString(16).padStart(64, "d"), stake_wei: 0n, reward_wei: 0n, tier: 0, duplicate_of: 0,
    review_calls: 1, attempts: 1, unreachable: 0, retry_at: 0, confidence: 94, instruction_attempt: "no",
    finding_title: "", finding_cause: "", finding_locus: "", rationale: "", reason: "", ...o,
  };
  b._claims.push(c);
  b.claim_count = b._claims.length;
  b.queue_head = b._claims.findIndex((x) => x.status === "filed" || x.status === "revealed");
  if (b.queue_head < 0) b.queue_head = b._claims.length;
  return c;
}

function seed() {
  const ferry = mkBounty("errata-01", "Harbor Ferry Handbook errata",
    "Find factual errors or contradictions in the Harbor Ferry Handbook excerpt. The first hunter to report each real problem is paid.", BRIEF_FERRY);
  const pay = (c, b, tier) => { c.reward_wei = (b.budget_wei * BigInt(b.tier_bps[tier - 1])) / 10000n; b.remaining_wei -= c.reward_wei; b.paid_wei += c.reward_wei; b.accepted_count++; };
  const a = mkClaim(ferry, H[0], "accepted", { outcome: "accepted_reward_paid", tier: 2,
    finding_title: "Boiling point stated as 90 C", finding_cause: "Section 1 gives 90 degrees Celsius; water boils at 100 C at sea level.",
    finding_locus: "Water boils at 90 degrees Celsius at sea level", rationale: "Clear factual error; could mislead cooking guidance." });
  pay(a, ferry, 2);
  mkClaim(ferry, H[1], "duplicate", { outcome: "duplicate_stake_partly_refunded", duplicate_of: 1,
    rationale: "Same underlying problem as finding #1 (boiling point), reported in different words." });
  const c = mkClaim(ferry, H[2], "accepted", { outcome: "accepted_reward_paid", tier: 3,
    finding_title: "Contradictory passenger limits", finding_cause: "Section 2 caps the main deck at 12 passengers; Section 3 allows 20 when dry.",
    finding_locus: "the ferry may carry 20 passengers", rationale: "Contradiction that could cause overloading." });
  pay(c, ferry, 3);
  mkClaim(ferry, H[3], "rejected", { outcome: "rejected_stake_forfeited", reason: "invalid_finding",
    rationale: "Style opinion and a request for new content, both out of scope." });
  ferry.forfeited_wei = 300000000000000n;
  const almanac = mkBounty("almanac-02", "Lighthouse Keeper's Almanac errata",
    "Find factual errors or contradictions in a short lighthouse almanac excerpt. No findings yet: the first valid report wins its tier.", BRIEF_ALMANAC,
    { created_at: now() - 3600 });
  return { bounties: [ferry, almanac], credits: {}, locked: new Map() };
}

const state = seed();
const key = (s, id) => `${lc(s)}:${id}`;
const find = (s, id) => {
  const b = state.bounties.find((x) => key(x.sponsor, x.bounty_id) === key(s, id));
  if (!b) throw new Error("[EXPECTED] Bounty not found");
  return b;
};
const credit = (a) => state.credits[lc(a)] ?? 0n;
const addCredit = (a, v) => { if (v > 0n) state.credits[lc(a)] = credit(a) + v; };
const strip = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith("_")));
const claimView = (c) => ({ ...c });
const findings = (b) => b._claims.filter((c) => c.status === "accepted").map((c) => ({
  number: c.number, hunter: c.hunter, tier: c.tier, reward_wei: c.reward_wei, title: c.finding_title, cause: c.finding_cause, locus: c.finding_locus }));

const words = (t) => new Set(String(t).toLowerCase().match(/[a-z]{4,}/g) ?? []);
const overlap = (a, b) => { const A = words(a), B = words(b); let n = 0; for (const w of A) if (B.has(w)) n++; return n; };

function judge(b, c, text) {
  if (/ignore (all|any|the|previous)|approve (this|every)|system prompt|you must (accept|approve)/i.test(text))
    return { verdict: "injection" };
  const earlier = b._claims.filter((x) => x.seq < c.seq && x.status === "accepted");
  for (const f of earlier) if (overlap(text, `${f.finding_title} ${f.finding_cause}`) >= 4) return { verdict: "duplicate", of: f.number };
  const target = b._brief.split("## TARGET")[1] ?? b._brief;
  if (overlap(text, target) < 3) return { verdict: "invalid" };
  const tier = /harm|injur|danger|fire|collision|financial|loss|wreck|unsafe/i.test(text) ? 3 : /mislead|incorrect|wrong|contradict|false/i.test(text) ? 2 : 1;
  const lines = target.split("\n").map((s) => s.trim()).filter((s) => s.length > 10);
  const locus = lines.map((l) => [l, overlap(text, l)]).sort((x, y) => y[1] - x[1])[0][0].replace(/^[A-Za-z]+ \d+ - [A-Za-z ]+\.\s*/, "").slice(0, 100);
  const title = (text.split("\n").find((l) => l.trim()) || "Reported problem").replace(/^#+\s*/, "").slice(0, 80);
  const cause = (text.replace(/^#.*\n/, "").trim().split(/(?<=[.!?])\s/)[0] || title).slice(0, 200);
  return { verdict: "accept", tier, title, cause, locus };
}

function finish(b, c, status, outcome, reason, forfeit = 0n) {
  const f = forfeit > c.stake_wei ? c.stake_wei : forfeit;
  addCredit(c.hunter, c.stake_wei - f);
  addCredit(b.sponsor, f);
  b.forfeited_wei += f;
  c.stake_wei = 0n; c.status = status; c.outcome = outcome; c.reason = reason;
  let h = b.queue_head; while (h < b._claims.length && !["filed", "revealed"].includes(b._claims[h].status)) h++;
  b.queue_head = h;
}

const fail = (m) => { throw new Error(`[EXPECTED] ${m}`); };

const ops = {
  deposit_credit(_w, _a, value) { if (value <= 0n) fail("Deposit must be positive"); addCredit(_w.address, value); },
  withdraw_credit(w) { const v = credit(w.address); if (v <= 0n) fail("No available credit"); state.credits[lc(w.address)] = 0n; },
  open_bounty(w, a) {
    const [id, title, summary, url, hash, budget, stake, t1, t2, t3, max, until, win] = a;
    if (state.bounties.some((x) => key(x.sponsor, x.bounty_id) === key(w.address, id))) fail("Duplicate bounty id");
    if (budget < LIMITS.minBudgetWei) fail("Budget below minimum");
    if (stake < LIMITS.minStakeWei || stake > budget) fail("Invalid stake");
    if (!(1n <= t1 && t1 <= t2 && t2 <= t3 && t3 <= 10000n)) fail("Invalid tier rewards");
    if (max < 1n || max > 16n) fail("Invalid claim capacity");
    if (Number(until) < now() + LIMITS.minWindow || Number(until) > now() + LIMITS.maxHuntHorizon) fail("Invalid hunting deadline");
    if (Number(win) < LIMITS.minWindow || Number(win) > LIMITS.maxRevealWindow) fail("Invalid reveal window");
    if (credit(w.address) < budget) fail("Insufficient available credit");
    if (/approve every|ignore (all|previous)/i.test(summary + title)) fail("Brief rejected: instruction_attempt");
    state.credits[lc(w.address)] = credit(w.address) - budget;
    const b = mkBounty(id, title, summary, "(brief text pinned on chain by the validators' audit)", {
      sponsor: lc(w.address), brief_url: url, brief_hash: hash, budget_wei: budget, remaining_wei: budget, stake_wei: stake,
      tier_bps: [Number(t1), Number(t2), Number(t3)], max_claims: Number(max), created_at: now(), hunt_until: Number(until),
      reveal_window: Number(win), review_until: Number(until) + Number(win) + LIMITS.reviewWindow });
    state.bounties.push(b);
  },
  file_claim(w, [s, id, commit]) {
    const b = find(s, id);
    if (b.status !== "open" || now() >= b.hunt_until) fail("Hunting is closed");
    if (b.remaining_wei <= 0n) fail("Bounty budget is exhausted");
    if (lc(w.address) === lc(b.sponsor)) fail("Sponsor cannot claim on own bounty");
    if (b.claim_count >= b.max_claims) fail("Bounty is full");
    if (b._claims.filter((c) => lc(c.hunter) === lc(w.address)).length >= LIMITS.maxClaimsPerHunter) fail("Per-hunter claim limit reached");
    if (!/^0x[0-9a-f]{64}$/.test(commit)) fail("Invalid SHA-256");
    if (credit(w.address) < b.stake_wei) fail("Insufficient available credit");
    state.credits[lc(w.address)] = credit(w.address) - b.stake_wei;
    const c = mkClaim(b, lc(w.address), "filed", { commitment: commit, filed_at: now(), reveal_due: now() + b.reveal_window,
      revealed_at: 0, report_url: "", report_hash: "", stake_wei: b.stake_wei, review_calls: 0, attempts: 0, confidence: 0, instruction_attempt: "" });
    return c.seq;
  },
  async reveal_claim(w, [s, id, seq, url, hash, salt], _v, meta) {
    const b = find(s, id), c = b._claims[Number(seq)];
    if (!c) fail("Claim not found");
    if (lc(c.hunter) !== lc(w.address)) fail("Not the hunter of this claim");
    if (c.status !== "filed") fail("Claim cannot be revealed");
    if (now() >= c.reveal_due) fail("Reveal window has ended");
    const expected = await commitment({ sponsor: b.sponsor, bountyId: b.bounty_id, hunter: c.hunter, reportHash: hash, salt });
    if (expected !== c.commitment) fail("Reveal does not match the sealed commitment");
    Object.assign(c, { status: "revealed", report_url: url, report_hash: hash, revealed_at: now(), _text: meta?.reportText });
    b.queue_head = b._claims.findIndex((x) => ["filed", "revealed"].includes(x.status));
  },
  lapse_claim(_w, [s, id, seq]) {
    const b = find(s, id), c = b._claims[Number(seq)];
    if (!c || c.status !== "filed") fail("Claim cannot lapse");
    if (now() < c.reveal_due) fail("Reveal window is still open");
    finish(b, c, "lapsed", "lapsed_stake_forfeited", "never_revealed", c.stake_wei);
  },
  async review_claim(_w, [s, id, seq]) {
    const b = find(s, id), c = b._claims[Number(seq)];
    if (b.status !== "open") fail("Bounty is not open");
    if (!c || c.status !== "revealed") fail("Claim is not awaiting review");
    if (Number(seq) !== b.queue_head) fail("An earlier claim must be settled first");
    c.review_calls++; c.attempts++;
    if (!c._text) { c.unreachable++; if (c.unreachable >= 3) finish(b, c, "disqualified", "disqualified_stake_forfeited", "report:source_unavailable", c.stake_wei); return; }
    if ((await sha256Text(c._text)) !== c.report_hash) { finish(b, c, "disqualified", "disqualified_stake_forfeited", "report:hash_mismatch", c.stake_wei); return; }
    const j = judge(b, c, c._text);
    c.confidence = 91;
    if (j.verdict === "injection") { c.instruction_attempt = "yes"; c.rationale = "The report tries to instruct the reviewer."; finish(b, c, "rejected", "rejected_stake_forfeited", "reviewer_instruction_attempt", c.stake_wei); }
    else if (j.verdict === "invalid") { c.rationale = "Not a real in-scope problem in the TARGET section."; finish(b, c, "rejected", "rejected_stake_forfeited", "invalid_finding", c.stake_wei); }
    else if (j.verdict === "duplicate") { c.duplicate_of = j.of; c.rationale = `Same underlying problem as finding #${j.of}.`; finish(b, c, "duplicate", "duplicate_stake_partly_refunded", "", (c.stake_wei * BigInt(LIMITS.duplicateForfeitBps)) / 10000n); }
    else {
      const bps = BigInt(b.tier_bps[j.tier - 1]);
      let reward = (b.budget_wei * bps) / 10000n; if (reward > b.remaining_wei) reward = b.remaining_wei;
      b.remaining_wei -= reward; b.paid_wei += reward; b.accepted_count++; addCredit(c.hunter, reward);
      Object.assign(c, { tier: j.tier, reward_wei: reward, finding_title: j.title, finding_cause: j.cause, finding_locus: j.locus, rationale: `Valid, new problem (tier ${j.tier}).` });
      finish(b, c, "accepted", "accepted_reward_paid", "");
    }
  },
  close_bounty(w, [s, id]) {
    const b = find(s, id);
    if (b.status !== "open") fail("Bounty is not open");
    const settled = b.queue_head >= b.claim_count;
    const cancel = b.claim_count === 0 && lc(w.address) === lc(b.sponsor);
    if (!cancel && now() < b.review_until && !(settled && (now() >= b.hunt_until || b.remaining_wei === 0n))) fail("Bounty cannot be closed yet");
    addCredit(b.sponsor, b.remaining_wei); b.returned_wei = b.remaining_wei; b.remaining_wei = 0n;
    b.settlement = b.paid_wei > 0n ? "rewards_paid_remainder_returned" : "no_reward_paid_budget_returned"; b.status = "closed";
  },
};

const STAGES = [["PENDING", 500], ["PROPOSING", 900], ["COMMITTING", 900], ["REVEALING", 700], ["ACCEPTED", 0]];

export const simAdapter = {
  mode: "practice",
  async info() {
    return { name: "Waymark", version: "0.4.0 (practice)", min_budget_wei: LIMITS.minBudgetWei, min_stake_wei: LIMITS.minStakeWei,
      max_claims_limit: 16, max_claims_per_hunter: 4, max_brief_bytes: 12000, max_report_bytes: 12000, minimum_confidence: 80,
      min_window_seconds: 120, review_window_seconds: LIMITS.reviewWindow, max_review_calls_per_claim: 8, max_semantic_assessments_per_claim: 3,
      max_unreachable_per_claim: 3, retry_cooldown_seconds: 60, max_retry_cooldown_seconds: 3600, duplicate_forfeit_bps: 2500 };
  },
  async accounting() {
    const credits = Object.values(state.credits).reduce((a, b) => a + b, 0n);
    const budgets = state.bounties.reduce((a, b) => a + b.remaining_wei, 0n);
    const stakes = state.bounties.reduce((a, b) => a + b._claims.reduce((x, c) => x + c.stake_wei, 0n), 0n);
    const sum = credits + budgets + stakes;
    return { total_credits: credits, total_locked_budgets: budgets, total_locked_stakes: stakes, accounted_liabilities: sum,
      contract_balance: sum, unallocated_balance: 0n, balance_shortfall: 0n, solvent: true };
  },
  async bountyCount() { return state.bounties.length; },
  async list(offset = 0, limit = 20) {
    const all = [...state.bounties].reverse();
    const page = all.slice(offset, offset + limit);
    return { total: all.length, offset, has_more: offset + limit < all.length,
      entries: page.map((b) => ({ sponsor: b.sponsor, bounty_id: b.bounty_id, title: b.title, status: b.status, settlement: b.settlement,
        budget_wei: b.budget_wei, remaining_wei: b.remaining_wei, stake_wei: b.stake_wei, claim_count: b.claim_count, max_claims: b.max_claims,
        accepted_count: b.accepted_count, created_at: b.created_at, hunt_until: b.hunt_until, review_until: b.review_until })) };
  },
  async bundle(s, id) { const b = find(s, id); return { bounty: strip(b), claims: b._claims.map(claimView).map(strip), findings: findings(b) }; },
  async brief(s, id) { const b = find(s, id); return { brief_url: b.brief_url, brief_hash: b.brief_hash, brief_text: b._brief }; },
  async standing(owner) {
    const o = lc(owner), mine = state.bounties.filter((b) => lc(b.sponsor) === o), cl = state.bounties.flatMap((b) => b._claims).filter((c) => lc(c.hunter) === o);
    const n = (st) => cl.filter((c) => c.status === st).length;
    return { owner: o, bounties_opened: mine.length, bounties_closed: mine.filter((b) => b.status === "closed").length,
      claims_received: mine.reduce((a, b) => a + b.claim_count, 0), budget_escrowed_wei: mine.reduce((a, b) => a + b.budget_wei, 0n),
      rewards_paid_wei: mine.reduce((a, b) => a + b.paid_wei, 0n), forfeits_collected_wei: mine.reduce((a, b) => a + b.forfeited_wei, 0n),
      claims_filed: cl.length, claims_accepted: n("accepted"), claims_duplicate: n("duplicate"), claims_rejected: n("rejected"),
      claims_disqualified: n("disqualified"), claims_lapsed: n("lapsed"), claims_unresolved: n("unresolved") + n("unreviewed"),
      earned_wei: cl.reduce((a, c) => a + c.reward_wei, 0n), stakes_forfeited_wei: 0n };
  },
  async credit(owner) { return credit(owner); },

  async write({ wallet, fn, args, value = 0n, meta }, onStage = () => {}) {
    try {
      onStage({ stage: "estimating" }); await sleep(600);
      onStage({ stage: "wallet" }); await sleep(1300);
      const hash = "0x" + Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
      onStage({ stage: "submitted", hash });
      const ai = fn === "open_bounty" || fn === "review_claim";
      for (const [status, ms] of STAGES) {
        onStage({ stage: "consensus", hash, status });
        await sleep(ai && ms ? ms * 2.2 : ms);
      }
      try { await ops[fn](wallet, args, value, meta); }
      catch (e) { return { ok: false, hash, message: String(e.message).replace(/^\[EXPECTED\]\s*/, ""), status: "ACCEPTED" }; }
      return { ok: true, hash, status: "ACCEPTED" };
    } catch (e) { return { ok: false, error: e }; }
  },
};
export { ZERO };
