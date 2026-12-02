# Design notes

## State machine

```
Bounty:  open ──close_bounty──► closed

Claim:   filed ──reveal_claim──► revealed ──review_claim──► accepted | duplicate | rejected
           │                        │                          disqualified | unresolved
           └─lapse / close──► lapsed └─close (window over)──► unreviewed
```

`queue_head` is the lowest claim that is still `filed` or `revealed`. Only the head can be
reviewed; everything before it is final. That single rule gives the priority semantics: when
claim *k* is reviewed, the findings index it is compared with is complete and will not change.

## The two kinds of AI step

`open_bounty` and `review_claim` both call `gl.vm.run_nondet(leader_fn, validator_fn)`.

* The **leader** fetches the evidence, hash-checks it, asks the model and returns a canonical
  result: `analysis`, `failure` (transient, authorizes nothing) or `evidence_issue` (the
  committed bytes themselves are unusable).
* A **validator** re-fetches independently, checks the leader's result is canonical and
  self-consistent, runs its own assessment and compares:

  | Leader's result | The validator agrees when |
  | --------------- | ------------------------- |
  | `failure` | it also fails (diagnostics may differ) |
  | `evidence_issue` | it sees the same issue |
  | `accept` | it also accepts, its tier is within 1, **and** its second model call judges the leader's fingerprint faithful |
  | `duplicate` | it points at the same earlier claim |
  | `invalid` / `injection` / `inconclusive` | it reaches the same verdict |
  | audit `approved` | same decision; the text the leader returns hashes to the committed SHA-256 |

Any exception inside a validator is a disagreement, never a crash.

## Canonical form and anchoring

* Model output is normalized to closed vocabularies and bounded text. Harmless quirks are
  tolerated (`92.0`, JSON booleans for yes/no, `null` for "none"); everything else is `failure`.
* Only an **accepted** assessment carries a fingerprint. A verdict that will not be recorded
  (duplicate, invalid, steering, inconclusive) carries none, so a sloppy quote can never turn a
  clear rejection into a retry loop.
* A recorded fingerprint must have a title, a cause and a **locus that occurs verbatim in the
  pinned brief** (case, spacing and markdown tolerant, at least 8 characters).

## Prompt-injection model

Every quoted document (brief, report, findings) is fenced with a tag derived from the SHA-256
of the documents involved; a document cannot contain its own hash, so none of them can print a
delimiter carrying the real tag. Quoted text is stripped of invisible/bidi/control characters
and any `BEGIN_/END_UNTRUSTED_` token is defanged. The findings list is **second-order**
text (model output built from hunters' reports, fed to later reviews): it is flattened to one
line per finding, fenced, length-bounded and re-verified by validators. Even a successful
injection could at worst mislabel one claim; it can never move money outside the verdict rules.

## Money

`total_credits + total_locked_budgets + total_locked_stakes` equals every wei ever deposited and
not yet withdrawn; the tests re-check it after every step of randomized lifecycles. No settlement
step emits a transfer, so one failing recipient cannot block anyone else.

## Liveness

* Review is permissionless: a sponsor cannot stall by not reviewing.
* A claim leaves the queue after at most 3 inconclusive assessments, 8 charged calls or
  3 unreachable-report calls; an unrevealed claim lapses at its own deadline.
* The brief is pinned on chain, so the sponsor's host going down after opening cannot block
  anything (a sponsor who takes a brief down cannot keep the budget by doing so).
* Everything still pending when the review window ends is swept by `close_bounty`.

## Known limits (by design, documented rather than hidden)

* No appeal and no human in the loop.
* Wash claims through a second sponsor-controlled address are possible; the budget returns to
  the sponsor, so the cost to hunters is effort, not funds. `get_standing` makes it visible.
* Slot-hogging costs the attacker the stake of every claim that is rejected, lapsed or
  disqualified, and gas for the rest.
* The quality of "same problem" decisions is the model's, bounded by the equivalence rules above.
