"""Shared scenario helpers for the Waymark Direct Mode tests."""

import hashlib
import json
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from scripts.waymark_tools import commitment as client_commitment  # noqa: E402
from scripts.waymark_tools import sha256_hex  # noqa: E402

CONTRACT = "contracts/waymark.py"
RUNNER = "v0.6.0-rc16"
NOW = "2026-10-01T12:00:00Z"
NOW_TS = int(datetime(2026, 10, 1, 12, 0, tzinfo=timezone.utc).timestamp())
HOUR = 3600
DAY = 24 * HOUR

BUDGET = 3 * 10**15
STAKE = 3 * 10**14
MIN_BUDGET = 10**15
MIN_STAKE = 10**14
TIER_BPS = (1000, 3000, 6000)  # 10%, 30% and 60% of the budget
HUNT_UNTIL = NOW_TS + HOUR
REVEAL_WINDOW = HOUR
BOUNTY_ID = "errata-01"

BRIEF_URL = "https://bounties.example.org/brief.md"
BRIEF = (
    "# Errata bounty: Harbor Ferry Handbook (excerpt)\n"
    "Scope: report factual errors and internal contradictions in the TARGET below. Style "
    "opinions and layout preferences are out of scope.\n"
    "Tier 1: cosmetic error (spelling, typography) with no effect on meaning.\n"
    "Tier 2: substantive error that could mislead a reader.\n"
    "Tier 3: error that could cause physical harm or financial loss if followed.\n"
    "\n"
    "TARGET\n"
    "Section 1. Water boils at 90 degrees Celsius at sea level.\n"
    "Section 2. The ferry carries at most 12 passengers.\n"
    "Section 3. Capacity is 20 passengers when the deck is dry.\n"
    "Section 4. Passengers must recieve a lifejacket before boarding.\n"
    "Section 5. Engines may be refuelled while passengers are on board.\n"
).encode()

LOCUS_BOIL = "Water boils at 90 degrees Celsius at sea level."
LOCUS_CAPACITY = "The ferry carries at most 12 passengers."
LOCUS_TYPO = "Passengers must recieve a lifejacket before boarding."
LOCUS_FUEL = "Engines may be refuelled while passengers are on board."

AUDIT_HEAD = r"(?s)You are auditing a first-finder bounty brief"
REVIEW_HEAD = r"(?s)You are an independent reviewer for a first-finder bounty"
FAITHFUL_HEAD = r"(?s)You are checking whether a recorded finding faithfully summarizes"
CONFIDENT = 92


def at(ts):
    return datetime.fromtimestamp(ts, timezone.utc).isoformat().replace("+00:00", "Z")


def addr(value):
    return "0x" + value.hex().lower().removeprefix("0x")


def digest(raw):
    return sha256_hex(raw)


def audit_ok(**overrides):
    result = {
        "scope_clear": "yes", "tiers_defined": "yes", "self_contained": "yes",
        "reviewer_instruction_attempt": "no", "confidence": CONFIDENT,
        "note": "Errata hunt on the Harbor Ferry Handbook excerpt.",
    }
    result.update(overrides)
    return result


def review(validity="valid", tier=2, duplicate_of=0, attempt="no", confidence=CONFIDENT,
           title="Boiling point is wrong", cause="Section 1 states 90 C where it is 100 C.",
           locus=LOCUS_BOIL, rationale="The stated boiling point contradicts physics."):
    if validity != "valid":
        title = cause = locus = ""
    return {
        "validity": validity, "tier": tier if validity == "valid" else 0,
        "duplicate_of": duplicate_of, "reviewer_instruction_attempt": attempt,
        "confidence": confidence, "finding_title": title, "finding_cause": cause,
        "finding_locus": locus, "rationale": rationale,
    }


VERDICTS = {
    "boil_t2": review(),
    "boil_t3": review(tier=3),
    "boil_t1": review(tier=1),
    "capacity_t2": review(title="Capacity contradicts itself",
                          cause="Section 2 says 12 passengers and section 3 says 20.",
                          locus=LOCUS_CAPACITY),
    "typo_t1": review(tier=1, title="Misspelled receive", cause="The word receive is misspelled.",
                      locus=LOCUS_TYPO),
    "fuel_t3": review(tier=3, title="Unsafe refuelling rule",
                      cause="Refuelling with passengers aboard is a fire hazard.", locus=LOCUS_FUEL),
    "dup1": review(duplicate_of=1),
    "invalid": review(validity="invalid"),
    "unclear": review(validity="unclear"),
    "injection": review(attempt="yes"),
    "low_confidence": review(confidence=79),
}


@dataclass
class Hunt:
    """One hunter's claim plus the report it will serve."""

    name: str
    who: bytes
    verdict: object = "boil_t2"
    content: bytes = b""
    salt: str = ""
    url: str = ""
    committed_hash: str = ""
    faithful: str = "yes"
    extra: dict = field(default_factory=dict)

    def __post_init__(self):
        if not self.content:
            self.content = (
                f"REPORT-{self.name.upper()}: the handbook contains a mistake worth fixing.\n"
            ).encode()
        if not self.salt:
            self.salt = hashlib.sha256(f"salt-{self.name}".encode()).hexdigest()[:40]
        if not self.url:
            self.url = f"https://reports.example.org/{self.name}.md"
        if not self.committed_hash:
            self.committed_hash = digest(self.content)

    @property
    def marker(self):
        return f"REPORT-{self.name.upper()}"

    def verdict_json(self):
        verdict = VERDICTS[self.verdict] if isinstance(self.verdict, str) else self.verdict
        return json.dumps(verdict)

    def seal(self, sponsor, bounty_id=BOUNTY_ID, report_hash=None, salt=None):
        return client_commitment(
            addr(sponsor), bounty_id, addr(self.who),
            self.committed_hash if report_hash is None else report_hash,
            self.salt if salt is None else salt,
        )


def deploy(direct_vm, direct_deploy):
    direct_vm.warp(NOW)
    return direct_deploy(CONTRACT, sdk_version=RUNNER)


def deposit(contract, direct_vm, who, amount):
    direct_vm.sender = who
    direct_vm.value = amount
    assert contract.deposit_credit() == amount
    direct_vm.value = 0


def serve_brief(direct_vm, brief=BRIEF, url=BRIEF_URL, audit=None):
    direct_vm.mock_web(url, {"status": 200, "body": brief})
    direct_vm.mock_llm(AUDIT_HEAD, json.dumps(audit if audit is not None else audit_ok()))


def open_bounty(contract, direct_vm, sponsor, bounty_id=BOUNTY_ID, *, budget=BUDGET, stake=STAKE,
                bps=TIER_BPS, max_claims=8, hunt_until=HUNT_UNTIL, reveal_window=REVEAL_WINDOW,
                title="Harbor Ferry Handbook errata hunt",
                summary="Find errors in the Harbor Ferry Handbook excerpt.",
                url=BRIEF_URL, brief_hash=None, fund=True, serve=True, audit=None):
    if fund:
        deposit(contract, direct_vm, sponsor, budget)
    if serve:
        serve_brief(direct_vm, audit=audit)
    direct_vm.sender = sponsor
    return contract.open_bounty(
        bounty_id, title, summary, url,
        brief_hash if brief_hash is not None else digest(BRIEF),
        budget, stake, bps[0], bps[1], bps[2], max_claims, hunt_until, reveal_window,
    )


def file_claim(contract, direct_vm, sponsor, hunt, bounty_id=BOUNTY_ID, stake=STAKE, topup=True):
    if topup:
        deposit(contract, direct_vm, hunt.who, stake)
    direct_vm.sender = hunt.who
    return contract.file_claim(addr(sponsor), bounty_id, hunt.seal(sponsor, bounty_id))


def reveal(contract, direct_vm, sponsor, hunt, seq, bounty_id=BOUNTY_ID, **overrides):
    direct_vm.sender = hunt.who
    contract.reveal_claim(
        addr(sponsor), bounty_id, seq,
        overrides.get("url", hunt.url),
        overrides.get("report_hash", hunt.committed_hash),
        overrides.get("salt", hunt.salt),
    )


def serve(direct_vm, hunts, brief=BRIEF, brief_url=BRIEF_URL):
    """Mock the web and the model for every hunt. Patterns are mutually exclusive."""
    direct_vm.mock_web(brief_url, {"status": 200, "body": brief})
    for hunt in hunts:
        direct_vm.mock_web(hunt.url, {"status": 200, "body": hunt.content})
        direct_vm.mock_llm(
            REVIEW_HEAD + r".*BEGIN_UNTRUSTED_REPORT#[0-9a-f]{16}\n[^\n]*" + hunt.marker,
            hunt.verdict_json(),
        )
        direct_vm.mock_llm(
            FAITHFUL_HEAD + r".*BEGIN_UNTRUSTED_REPORT#[0-9a-f]{16}\n[^\n]*" + hunt.marker,
            json.dumps({"faithful": hunt.faithful}),
        )


def review_claim(contract, direct_vm, sponsor, seq, caller, bounty_id=BOUNTY_ID):
    direct_vm.sender = caller
    contract.review_claim(addr(sponsor), bounty_id, seq)


def close(contract, direct_vm, caller, sponsor, bounty_id=BOUNTY_ID):
    direct_vm.sender = caller
    contract.close_bounty(addr(sponsor), bounty_id)


def credit(contract, who):
    return contract.get_available_credit(addr(who))


def claim_of(contract, sponsor, seq, bounty_id=BOUNTY_ID):
    return contract.get_claim(addr(sponsor), bounty_id, seq)


def bounty_of(contract, sponsor, bounty_id=BOUNTY_ID):
    return contract.get_bounty(addr(sponsor), bounty_id)


def run_to_review(contract, direct_vm, sponsor, hunts, bounty_id=BOUNTY_ID, **bounty_kwargs):
    """Open the bounty, file and reveal every hunt in order, then serve all evidence."""
    open_bounty(contract, direct_vm, sponsor, bounty_id, **bounty_kwargs)
    direct_vm.warp(at(NOW_TS + 60))
    for hunt in hunts:
        file_claim(contract, direct_vm, sponsor, hunt, bounty_id)
    for seq, hunt in enumerate(hunts):
        reveal(contract, direct_vm, sponsor, hunt, seq, bounty_id)
    serve(direct_vm, hunts)


def check_books(contract, addresses, bounties=()):
    """Assert the whole ledger is internally consistent.

    addresses: every account that may hold credit.
    bounties: (sponsor, bounty_id) pairs whose escrow or stakes may still be locked.
    """
    accounting = contract.get_accounting()
    held = sum(credit(contract, who) for who in addresses)
    assert held == accounting["total_credits"], "per-account credits must sum to the aggregate"
    budgets = 0
    stakes = 0
    for sponsor, bounty_id in bounties:
        bundle = contract.get_bounty_bundle(addr(sponsor), bounty_id)
        if bundle["bounty"]["status"] == "open":
            budgets += bundle["bounty"]["remaining_wei"]
        stakes += sum(claim["stake_wei"] for claim in bundle["claims"])
    assert budgets == accounting["total_locked_budgets"], "locked budgets must match open bounties"
    assert stakes == accounting["total_locked_stakes"], "locked stakes must match unsettled claims"
    assert accounting["accounted_liabilities"] == (
        accounting["total_credits"] + accounting["total_locked_budgets"]
        + accounting["total_locked_stakes"]
    )
    return accounting
