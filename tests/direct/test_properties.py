"""Randomized whole-lifecycle runs that must keep every ledger and queue invariant."""

import random

import pytest

from tests.direct.support import (
    BOUNTY_ID, NOW_TS, Hunt, addr, at, check_books, close, credit, deploy, digest, file_claim,
    open_bounty, review_claim, reveal, serve,
)

POOL = ["boil_t1", "boil_t2", "boil_t3", "capacity_t2", "typo_t1", "fuel_t3", "dup1", "invalid",
        "unclear", "injection", "low_confidence"]
TERMINAL = {"accepted", "duplicate", "rejected", "disqualified", "lapsed", "unresolved", "unreviewed"}


def _invariants(contract, sponsor, everyone, deposited, previous_head):
    bundle = contract.get_bounty_bundle(addr(sponsor), BOUNTY_ID)
    bounty, claims = bundle["bounty"], bundle["claims"]
    accounting = check_books(contract, everyone, [(sponsor, BOUNTY_ID)])
    assert accounting["accounted_liabilities"] == deposited, "no wei may appear or vanish"
    head = bounty["queue_head"]
    assert head >= previous_head and head <= bounty["claim_count"]
    for index, claim in enumerate(claims):
        if index < head:
            assert claim["status"] in TERMINAL, "everything before the head is settled"
            assert claim["stake_wei"] == 0
        elif index == head:
            assert claim["status"] in ("filed", "revealed")
        if claim["status"] in TERMINAL:
            assert claim["stake_wei"] == 0 and claim["outcome"]
        else:
            assert claim["stake_wei"] == bounty["stake_wei"]
        if claim["status"] != "accepted":
            assert claim["reward_wei"] == 0
    paid = sum(claim["reward_wei"] for claim in claims)
    assert paid == bounty["paid_wei"]
    assert bounty["accepted_count"] == sum(1 for c in claims if c["status"] == "accepted")
    assert bounty["remaining_wei"] + bounty["paid_wei"] + bounty["returned_wei"] == bounty["budget_wei"]
    assert len(bundle["findings"]) == bounty["accepted_count"]
    for finding in bundle["findings"]:
        assert finding["title"] and finding["cause"] and finding["locus"]
    return head


@pytest.mark.parametrize("seed", range(40))
def test_random_bounties_keep_the_books_and_the_queue_consistent(
    direct_vm, direct_deploy, actors, seed
):
    rng = random.Random(seed)
    contract = deploy(direct_vm, direct_deploy)
    sponsor = actors[0]
    count = rng.randint(1, 8)
    budget = rng.choice([10**15, 3 * 10**15, 5 * 10**15])
    stake = rng.choice([10**14, 3 * 10**14])
    bps = tuple(sorted(rng.randint(1, 10_000) for _ in range(3)))
    hunts, plan = [], []
    for index in range(count):
        tampered = rng.random() < 0.1
        hunt = Hunt(f"h{index}", actors[1 + index], rng.choice(POOL),
                    committed_hash=digest(b"promised") if tampered else "")
        hunts.append(hunt)
        plan.append({"reveal": rng.random() < 0.8, "down": rng.random() < 0.1})
    everyone = [sponsor] + [h.who for h in hunts]
    deposited = budget + stake * count

    open_bounty(contract, direct_vm, sponsor, budget=budget, stake=stake, bps=bps, max_claims=count)
    now = NOW_TS + 60
    direct_vm.warp(at(now))
    for hunt in hunts:
        file_claim(contract, direct_vm, sponsor, hunt, stake=stake)
    for seq, (hunt, how) in enumerate(zip(hunts, plan)):
        if how["reveal"]:
            reveal(contract, direct_vm, sponsor, hunt, seq)
    serve(direct_vm, hunts)
    for hunt, how in zip(hunts, plan):
        if how["down"]:
            direct_vm.mock_web(hunt.url, {"status": 503, "body": b""})
    head = _invariants(contract, sponsor, everyone, deposited, 0)

    for _ in range(200):
        bounty = contract.get_bounty(addr(sponsor), BOUNTY_ID)
        if bounty["queue_head"] >= bounty["claim_count"]:
            break
        claim = contract.get_claim(addr(sponsor), BOUNTY_ID, bounty["queue_head"])
        caller = rng.choice(everyone)
        # a review or lapse out of order must always be refused
        if bounty["queue_head"] + 1 < bounty["claim_count"] and rng.random() < 0.3:
            with direct_vm.expect_revert():
                review_claim(contract, direct_vm, sponsor, bounty["queue_head"] + 1, caller)
        if rng.random() < 0.2:
            with direct_vm.expect_revert():
                close(contract, direct_vm, caller, sponsor)  # never closable mid-queue
        if claim["status"] == "revealed":
            now = max(now, claim["retry_at"])
            direct_vm.warp(at(now))
            review_claim(contract, direct_vm, sponsor, claim["seq"], caller)
        else:
            now = max(now, claim["reveal_due"])
            direct_vm.warp(at(now))
            direct_vm.sender = caller
            contract.lapse_claim(addr(sponsor), BOUNTY_ID, claim["seq"])
        head = _invariants(contract, sponsor, everyone, deposited, head)
    else:
        pytest.fail("the queue did not drain")

    now = max(now, contract.get_bounty(addr(sponsor), BOUNTY_ID)["hunt_until"])
    direct_vm.warp(at(now))
    close(contract, direct_vm, rng.choice(everyone), sponsor)
    _invariants(contract, sponsor, everyone, deposited, head)
    final = contract.get_bounty(addr(sponsor), BOUNTY_ID)
    assert final["status"] == "closed" and final["remaining_wei"] == 0
    accounting = contract.get_accounting()
    assert accounting["total_locked_budgets"] == 0 and accounting["total_locked_stakes"] == 0
    assert accounting["total_credits"] == deposited
    for who in everyone:
        direct_vm.sender = who
        if credit(contract, who):
            contract.withdraw_credit()
    assert contract.get_accounting()["total_credits"] == 0
