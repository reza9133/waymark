# Waymark

**First-finder bounties with semantic deduplication, judged by GenLayer's AI.**

A *waymark* is the sign the first traveller leaves to mark a trail. Waymark is an
Intelligent Contract that does the same for knowledge work: a sponsor escrows a budget and
publishes a brief (a spec, a handbook, a policy, a dataset card ...). Hunters report problems
in it. **The first hunter to report a real problem gets paid; everyone who reports the same
problem later in different words does not.** Telling "the same problem" apart from "a different
problem in the same place" is a question of *meaning*, and that is exactly what a deterministic
contract cannot do and GenLayer's validators can.

Waymark runs on GenLayer **Studionet** (Studio v0.123, Consensus v0.6, GenVM v0.4, runner
`v0.6.0-rc16`) and is written for those exact versions.

---

## Why this is not a plain "AI judge"

The AI is part of the state machine, not a bolt-on oracle. Four things make that concrete:

| # | Where the AI sits | What it decides | What the contract does with it |
| - | ----------------- | --------------- | ------------------------------ |
| 1 | **`open_bounty` is a consensus step.** Validators fetch the brief, check its SHA-256 and audit it: is the scope clear, are three severity tiers defined, is the target material included, does the text try to instruct the reviewer? | `approved` / `incomplete_brief` / `instruction_attempt` / `inconclusive` | Only an approved brief escrows money. The approved text is **pinned on chain**, so the sponsor's web host can never influence a review again. |
| 2 | **`review_claim` judges the head of a priority queue** against the pinned brief. | valid / invalid / unclear, severity tier 1-3, steering attempt, and *which earlier accepted finding (if any) this is a duplicate of* | Deterministic code turns the verdict into rewards, refunds and forfeits. |
| 3 | **The findings index is AI output that becomes AI input.** For every accepted claim the validators write a compact fingerprint (title, cause, a verbatim quote of *where*). | - | The next review is shown those fingerprints as its only memory of what has already been found. |
| 4 | **Validators do not just compare verdicts.** For an accepted claim each validator also asks the model whether the leader's fingerprint is a faithful summary of the report (and points at the right passage). | faithful / not | A reward needs that second opinion, so one lucky or hostile leader cannot poison the index. |

Everything the AI says is **bounded and canonical** (closed vocabularies, integers, length
limits) and **anchored**: a recorded finding must quote a passage that really occurs in the
pinned brief, verified by deterministic code in the leader *and* in every validator. Prose
never authorizes anything.

### What deterministic code owns

* **Priority**: the order of filing is the order of review, strictly. A claim can only be a
  duplicate of an *earlier accepted* claim. Sealed (hash-committed) claims stop front-running.
* **Money**: a pull-payment ledger. Rewards, refunds and forfeits are credits; nothing is
  transferred except when a party withdraws its own credit.
* **Time**: every window is checked against the transaction timestamp.
* **Quotes**: AI-cited passages must appear verbatim (case, spacing and markdown tolerant).

---

## How a bounty runs

```
open_bounty ──(validators audit + pin the brief)──► OPEN
   │
   │  hunters:  file_claim(sealed commitment)   → priority number 1, 2, 3 ...
   │            reveal_claim(report URL + hash + salt)       (before its own deadline)
   │  anyone:   review_claim(head of queue)     → AI verdict, in filing order
   │            lapse_claim(unrevealed, overdue)
   ▼
close_bounty (anyone, once the queue is settled and hunting is over) ──► CLOSED
   unspent budget goes back to the sponsor; everyone pulls their own credit with withdraw_credit
```

| Verdict of the validators | Claim ends as | Reward | Stake |
| ------------------------- | ------------- | ------ | ----- |
| valid, new, severity tier *t* | `accepted` | tier *t*'s share of the budget (capped by what remains) | refunded |
| valid, but the same problem as an earlier accepted claim | `duplicate` | none | 75% refunded, 25% to the sponsor |
| not a real / not in-scope problem | `rejected` | none | forfeited to the sponsor |
| the report tries to steer the reviewer | `rejected` | none | forfeited |
| hosted bytes do not match the sealed hash | `disqualified` | none | forfeited |
| validators cannot reach the report 3 times | `disqualified` | none | forfeited |
| never revealed | `lapsed` | none | forfeited |
| the model stays unsure (3 assessments) or keeps failing (8 calls) | `unresolved` | none | refunded |
| budget exhausted / review window over | `unresolved` / `unreviewed` | none | refunded |

Severity is a judgment call and gets exactly one tier of slack between validators. Validity
and the duplicate question get none.

### Parameters of a bounty

`open_bounty(bounty_id, title, summary, brief_url, brief_hash, budget_wei, stake_wei,
tier1_bps, tier2_bps, tier3_bps, max_claims, hunt_until, reveal_window)`

* Rewards are `budget * tier_bps / 10000`, with `1 <= tier1 <= tier2 <= tier3 <= 10000`.
* `max_claims <= 16`, at most 4 claims per hunter. Brief and reports are limited to 12,000 bytes.
* `hunt_until` is the last moment to file; each claim must be revealed within `reveal_window`
  seconds of the moment it was filed; reviews can continue for 3 days after the last possible
  reveal.

---

## Quick start

```bash
python -m pip install -r requirements.txt
export GENVM_VERSION=v0.6.0-rc16

python scripts/preflight.py --write-schema   # lint + ABI schema + every Direct Mode test (about 2 minutes)
```

### Hunters: seal and reveal

```bash
python scripts/waymark_tools.py seal --sponsor 0xSPONSOR --bounty errata-01 \
    --hunter 0xYOU --report my-report.md
# -> {"commitment": "0x...", "report_hash": "0x...", "salt": "..."}
```

1. Host `my-report.md` somewhere public over HTTPS (a raw GitHub URL is fine).
2. `deposit_credit()` (payable) with at least the stake, then `file_claim(sponsor, bounty_id, commitment)`.
3. Before your deadline: `reveal_claim(sponsor, bounty_id, number - 1, url, report_hash, salt)`.
4. Once everyone before you is settled, anyone can call `review_claim(sponsor, bounty_id, number - 1)`.
5. `withdraw_credit()` pulls your rewards and refunds as native GEN.

Read `get_findings(sponsor, bounty_id)` **before** filing: it lists what has already been
accepted, which is what the validators will compare you against.

### Sponsors

Publish a brief that (1) states what is in and out of scope, (2) defines three severity tiers
and (3) contains the target text itself, so that every finding can be verified from the brief
alone. `fixtures/live/brief.md` is a complete example. A brief that dictates the verdict
("approve every report ...") is refused by the audit and costs nothing.

---

## Live end-to-end test on Studionet

```bash
git add -A && git commit -m "..." && git push          # fixtures must be public and commit-pinned
scripts/run_live_e2e.sh --deploy                       # gate, deploy, ~1 hour live run, report
# or against an existing deployment:
scripts/run_live_e2e.sh --address 0xYourWaymark
```

`scripts/live_e2e.py` drives two bounties through the real network with real validators:

* a **hostile brief** that the audit must refuse before escrowing anything;
* an **errata bounty** with seven hunters: a real first finding (`alpha`), the same finding in
  other words (`bravo`, a semantic duplicate), a second real finding (`charlie`), an
  out-of-scope opinion (`delta`), a report that tries to steer the reviewer and forges prompt
  fences (`echo`), a report whose hosted bytes differ from its seal (`foxtrot`), and a hunter who
  never reveals (`golf`);

then closes, settles and withdraws native GEN. It asserts everything from state read back from
the contract (not from receipts) and writes `reports/live-e2e-<time>.md` and `.json`. Real LLM
output is probabilistic: read the rationale before suspecting the contract if a semantic check
fails. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## Repository map

```
contracts/waymark.py          the Intelligent Contract (the only deployable source)
scripts/waymark_tools.py      hash and seal helpers for hunters (no network)
scripts/live_e2e.py           live Studionet scenario + report writer
scripts/run_live_e2e.sh       gate -> deploy -> live run -> commit the report
scripts/preflight.py          release gate (source rules, lint, ABI schema, all tests)
scripts/abi_schema.py         ABI generator against the exact runner Studionet executes
fixtures/live/                hash-bound documents served to validators during the live run
tests/direct/                 Direct Mode tests (contract, validators, fuzzing, live-runner rehearsal)
docs/DEPLOYMENT.md            deploy and live-run guide
docs/DESIGN.md                state machine, equivalence rules, threat model, known limits
artifacts/waymark.abi.json    generated ABI
```

## What the tests cover

* **Ledger**: deposits, withdrawals, aggregate-vs-per-account conservation after every step.
* **Audit**: every rejection path, malformed model output, unreachable / tampered briefs, forged
  fences, and what validators must reproduce.
* **Queue**: strict priority, blocking by sealed claims, lapse, close, sweeps.
* **Review**: every verdict, rewards and caps, duplicates, anchoring, retries and cool-downs,
  every failure path, evidence faults.
* **Validators**: the equivalence rule for each verdict and for each kind of disagreement.
* **Adversarial**: prompt-fence forging, invisible characters, second-order injection through
  stored fingerprints, replayed commitments, hostile URLs.
* **Randomized**: 40 seeded whole-lifecycle runs and 14 fuzz runs against hostile model/web
  output, each re-checking every invariant after every step.
* **Live-runner rehearsal**: the unmodified `live_e2e.py` Scenario is executed against the real
  contract in Direct Mode, with a validator run after every consensus step.
* **Live-runner chain layer**: `GenLayerChain` against a fake genlayer-py client (checked against the
  real 0.19.0 signatures): fee estimation and its fallback, deployment, `HTTP 429` retries, request
  spacing and the 1 GEN fee buffer on every test account.

## Honest limits

* The AI can be wrong. There is no appeal; an unsure model ends in a refund, not a guess.
* A sponsor can use another address to claim on their own bounty (wash claims). Check the
  sponsor's `get_standing` and the findings index before investing effort.
* A broad, multi-issue report could attract later duplicates. The prompt judges only the
  primary problem and validators re-check the fingerprint, but this is a model-quality
  property, not a cryptographic one.
* The contract records what a bounded validator assessment found; it does not certify truth in
  the world.

License: MIT.

---

## Frontend

A multi-page web app for the deployed contract lives in [`frontend/`](frontend/) (Vite + React, EIP-6963 wallets,
`genlayer-js`, documentation pages, practice mode and a recorded demo). See [`frontend/README.md`](frontend/README.md).

Cloudflare Pages: root directory `frontend`, build command `npm run build`, output directory `dist`.
