"""file_claim, reveal_claim and lapse_claim, plus the priority queue they feed."""

import pytest

from scripts.waymark_tools import commitment as client_commitment
from tests.direct.support import (
    BOUNTY_ID, BUDGET, HOUR, HUNT_UNTIL, NOW_TS, REVEAL_WINDOW, STAKE, Hunt, addr, at, bounty_of,
    check_books, claim_of, close, credit, deploy, deposit, digest, file_claim, open_bounty,
    review_claim, reveal, serve,
)


def _bounty(direct_vm, direct_deploy, actors, **kwargs):
    contract = deploy(direct_vm, direct_deploy)
    open_bounty(contract, direct_vm, actors[0], **kwargs)
    direct_vm.warp(at(NOW_TS + 60))
    return contract


def test_filing_assigns_consecutive_priority_numbers_and_locks_the_stake(
    direct_vm, direct_deploy, actors
):
    contract = _bounty(direct_vm, direct_deploy, actors)
    sponsor = actors[0]
    hunts = [Hunt(n, actors[i + 1]) for i, n in enumerate(("alpha", "bravo", "charlie"))]
    assert [file_claim(contract, direct_vm, sponsor, h) for h in hunts] == [0, 1, 2]
    bounty = bounty_of(contract, sponsor)
    assert bounty["claim_count"] == 3 and bounty["queue_head"] == 0
    for seq, hunt in enumerate(hunts):
        claim = claim_of(contract, sponsor, seq)
        assert claim["status"] == "filed" and claim["stake_wei"] == STAKE
        assert claim["commitment"] == hunt.seal(sponsor)
        assert claim["number"] == seq + 1
        assert claim["reveal_due"] == claim["filed_at"] + REVEAL_WINDOW
        assert credit(contract, hunt.who) == 0
    assert contract.get_accounting()["total_locked_stakes"] == 3 * STAKE
    assert contract.get_standing(addr(actors[1]))["claims_filed"] == 1
    assert contract.get_standing(addr(sponsor))["claims_received"] == 3
    check_books(contract, [sponsor] + [h.who for h in hunts], [(sponsor, BOUNTY_ID)])


def test_one_hunter_may_file_several_claims_up_to_the_limit(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    hunter = actors[1]
    for i in range(4):
        file_claim(contract, direct_vm, actors[0], Hunt(f"h{i}", hunter))
    with direct_vm.expect_revert("Per-hunter claim limit reached"):
        file_claim(contract, direct_vm, actors[0], Hunt("h5", hunter))
    # another hunter is unaffected
    assert file_claim(contract, direct_vm, actors[0], Hunt("other", actors[2])) == 4


def test_the_sponsor_cannot_claim_on_their_own_bounty(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    with direct_vm.expect_revert("Sponsor cannot claim on own bounty"):
        file_claim(contract, direct_vm, actors[0], Hunt("self", actors[0]))


def test_a_full_bounty_rejects_more_claims(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors, max_claims=2)
    file_claim(contract, direct_vm, actors[0], Hunt("a", actors[1]))
    file_claim(contract, direct_vm, actors[0], Hunt("b", actors[2]))
    with direct_vm.expect_revert("Bounty is full"):
        file_claim(contract, direct_vm, actors[0], Hunt("c", actors[3]))


def test_sixteen_claims_fill_a_maximum_bounty(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors, max_claims=16, budget=BUDGET)
    hunters = actors[1:17]
    for i, who in enumerate(hunters):
        assert file_claim(contract, direct_vm, actors[0], Hunt(f"h{i}", who)) == i
    assert bounty_of(contract, actors[0])["claim_count"] == 16
    with direct_vm.expect_revert("Bounty is full"):
        file_claim(contract, direct_vm, actors[0], Hunt("late", actors[17]))


def test_filing_requires_credit_for_the_stake(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    hunt = Hunt("poor", actors[1])
    deposit(contract, direct_vm, actors[1], STAKE - 1)
    with direct_vm.expect_revert("Insufficient available credit"):
        file_claim(contract, direct_vm, actors[0], hunt, topup=False)
    assert bounty_of(contract, actors[0])["claim_count"] == 0


@pytest.mark.parametrize("bad", ["", "0x1234", "0x" + "z" * 64, "ab" * 32])
def test_filing_rejects_a_malformed_commitment(direct_vm, direct_deploy, actors, bad):
    contract = _bounty(direct_vm, direct_deploy, actors)
    deposit(contract, direct_vm, actors[1], STAKE)
    direct_vm.sender = actors[1]
    with direct_vm.expect_revert("Invalid SHA-256"):
        contract.file_claim(addr(actors[0]), BOUNTY_ID, bad)
    assert credit(contract, actors[1]) == STAKE


def test_filing_after_the_hunting_deadline_is_rejected(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    file_claim(contract, direct_vm, actors[0], Hunt("ok", actors[1]))
    direct_vm.warp(at(HUNT_UNTIL - 1))
    file_claim(contract, direct_vm, actors[0], Hunt("last", actors[2]))
    direct_vm.warp(at(HUNT_UNTIL))
    with direct_vm.expect_revert("Hunting is closed"):
        file_claim(contract, direct_vm, actors[0], Hunt("late", actors[3]))


def test_filing_on_an_unknown_bounty_is_rejected(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    deposit(contract, direct_vm, actors[1], STAKE)
    direct_vm.sender = actors[1]
    with direct_vm.expect_revert("Bounty not found"):
        contract.file_claim(addr(actors[0]), "nope", digest(b"x"))
    with direct_vm.expect_revert("Bounty not found"):
        contract.file_claim(addr(actors[2]), BOUNTY_ID, digest(b"x"))


# --------------------------------------------------------------------------- reveal


def test_reveal_publishes_the_report_and_keeps_the_stake_locked(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    hunt = Hunt("alpha", actors[1])
    file_claim(contract, direct_vm, actors[0], hunt)
    direct_vm.warp(at(NOW_TS + 120))
    reveal(contract, direct_vm, actors[0], hunt, 0)
    claim = claim_of(contract, actors[0], 0)
    assert claim["status"] == "revealed"
    assert claim["report_url"] == hunt.url and claim["report_hash"] == hunt.committed_hash
    assert claim["revealed_at"] == NOW_TS + 120
    assert claim["stake_wei"] == STAKE


def test_reveal_may_happen_after_the_hunting_deadline_but_before_the_claim_deadline(
    direct_vm, direct_deploy, actors
):
    contract = _bounty(direct_vm, direct_deploy, actors)
    hunt = Hunt("alpha", actors[1])
    file_claim(contract, direct_vm, actors[0], hunt)
    due = claim_of(contract, actors[0], 0)["reveal_due"]
    assert due > HUNT_UNTIL - HOUR
    direct_vm.warp(at(due - 1))
    reveal(contract, direct_vm, actors[0], hunt, 0)
    assert claim_of(contract, actors[0], 0)["status"] == "revealed"


def test_reveal_at_the_claim_deadline_is_too_late(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    hunt = Hunt("alpha", actors[1])
    file_claim(contract, direct_vm, actors[0], hunt)
    direct_vm.warp(at(claim_of(contract, actors[0], 0)["reveal_due"]))
    with direct_vm.expect_revert("Reveal window has ended"):
        reveal(contract, direct_vm, actors[0], hunt, 0)


@pytest.mark.parametrize("override", [
    {"salt": "x" * 40},
    {"report_hash": digest(b"another report")},
])
def test_reveal_must_match_the_sealed_commitment(direct_vm, direct_deploy, actors, override):
    contract = _bounty(direct_vm, direct_deploy, actors)
    hunt = Hunt("alpha", actors[1])
    file_claim(contract, direct_vm, actors[0], hunt)
    with direct_vm.expect_revert("does not match the sealed commitment"):
        reveal(contract, direct_vm, actors[0], hunt, 0, **override)
    assert claim_of(contract, actors[0], 0)["status"] == "filed"


def test_the_report_url_is_not_part_of_the_commitment(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    hunt = Hunt("alpha", actors[1])
    file_claim(contract, direct_vm, actors[0], hunt)
    reveal(contract, direct_vm, actors[0], hunt, 0, url="https://elsewhere.example.net/r.md")
    assert claim_of(contract, actors[0], 0)["report_url"] == "https://elsewhere.example.net/r.md"


def test_only_the_claims_hunter_can_reveal_it(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    hunt = Hunt("alpha", actors[1])
    file_claim(contract, direct_vm, actors[0], hunt)
    thief = Hunt("alpha", actors[2], salt=hunt.salt, content=hunt.content)
    with direct_vm.expect_revert("Not the hunter of this claim"):
        reveal(contract, direct_vm, actors[0], thief, 0)


def test_a_commitment_cannot_be_replayed_by_copying_it_from_chain(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    victim = Hunt("victim", actors[1])
    file_claim(contract, direct_vm, actors[0], victim)
    copy = client_commitment(addr(actors[0]), BOUNTY_ID, addr(actors[1]), victim.committed_hash,
                             victim.salt)
    assert copy == claim_of(contract, actors[0], 0)["commitment"]
    deposit(contract, direct_vm, actors[2], STAKE)
    direct_vm.sender = actors[2]
    seq = contract.file_claim(addr(actors[0]), BOUNTY_ID, copy)  # the copycat files the same seal
    direct_vm.sender = actors[2]
    with direct_vm.expect_revert("does not match the sealed commitment"):
        contract.reveal_claim(addr(actors[0]), BOUNTY_ID, seq, victim.url, victim.committed_hash,
                              victim.salt)


def test_a_claim_cannot_be_revealed_twice(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    hunt = Hunt("alpha", actors[1])
    file_claim(contract, direct_vm, actors[0], hunt)
    reveal(contract, direct_vm, actors[0], hunt, 0)
    with direct_vm.expect_revert("Claim cannot be revealed"):
        reveal(contract, direct_vm, actors[0], hunt, 0)


@pytest.mark.parametrize("override,message", [
    ({"url": "http://reports.example.org/a.md"}, "Invalid HTTPS URL"),
    ({"url": "https://10.0.0.1/a.md"}, "IP-literal URL target"),
    ({"salt": "short"}, "Invalid salt"),
    ({"salt": "has space in it !!!!"}, "Invalid salt"),
    ({"report_hash": "0xabc"}, "Invalid SHA-256"),
])
def test_reveal_validates_its_inputs(direct_vm, direct_deploy, actors, override, message):
    contract = _bounty(direct_vm, direct_deploy, actors)
    hunt = Hunt("alpha", actors[1])
    file_claim(contract, direct_vm, actors[0], hunt)
    with direct_vm.expect_revert(message):
        reveal(contract, direct_vm, actors[0], hunt, 0, **override)


def test_reveal_of_an_unknown_claim_is_rejected(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    hunt = Hunt("alpha", actors[1])
    with direct_vm.expect_revert("Claim not found"):
        reveal(contract, direct_vm, actors[0], hunt, 0)


# ---------------------------------------------------------------------------- lapse


def test_an_unrevealed_claim_lapses_and_forfeits_its_stake_to_the_sponsor(
    direct_vm, direct_deploy, actors
):
    contract = _bounty(direct_vm, direct_deploy, actors)
    sponsor, ghost = actors[0], Hunt("ghost", actors[1])
    file_claim(contract, direct_vm, sponsor, ghost)
    direct_vm.sender = actors[5]
    with direct_vm.expect_revert("Reveal window is still open"):
        contract.lapse_claim(addr(sponsor), BOUNTY_ID, 0)
    direct_vm.warp(at(claim_of(contract, sponsor, 0)["reveal_due"]))
    contract.lapse_claim(addr(sponsor), BOUNTY_ID, 0)  # anyone may
    claim = claim_of(contract, sponsor, 0)
    assert claim["status"] == "lapsed" and claim["outcome"] == "lapsed_stake_forfeited"
    assert claim["reason"] == "never_revealed" and claim["stake_wei"] == 0
    assert credit(contract, sponsor) == STAKE and credit(contract, ghost.who) == 0
    assert bounty_of(contract, sponsor)["forfeited_wei"] == STAKE
    assert bounty_of(contract, sponsor)["queue_head"] == 1
    assert contract.get_standing(addr(ghost.who))["claims_lapsed"] == 1
    assert contract.get_standing(addr(ghost.who))["stakes_forfeited_wei"] == STAKE
    assert contract.get_standing(addr(sponsor))["forfeits_collected_wei"] == STAKE
    with direct_vm.expect_revert("Claim cannot lapse"):
        contract.lapse_claim(addr(sponsor), BOUNTY_ID, 0)
    check_books(contract, [sponsor, ghost.who], [(sponsor, BOUNTY_ID)])


def test_a_revealed_claim_cannot_be_lapsed(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    hunt = Hunt("alpha", actors[1])
    file_claim(contract, direct_vm, actors[0], hunt)
    reveal(contract, direct_vm, actors[0], hunt, 0)
    direct_vm.warp(at(NOW_TS + 10 * HOUR))
    with direct_vm.expect_revert("Claim cannot lapse"):
        contract.lapse_claim(addr(actors[0]), BOUNTY_ID, 0)


# ----------------------------------------------------------------------------- queue


def test_review_is_strictly_in_filing_order(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    sponsor = actors[0]
    first, second = Hunt("first", actors[1]), Hunt("second", actors[2], "typo_t1")
    file_claim(contract, direct_vm, sponsor, first)
    file_claim(contract, direct_vm, sponsor, second)
    reveal(contract, direct_vm, sponsor, second, 1)  # the later claim is ready first
    serve(direct_vm, [first, second])
    with direct_vm.expect_revert("An earlier claim must be settled first"):
        review_claim(contract, direct_vm, sponsor, 1, sponsor)
    assert claim_of(contract, sponsor, 1)["status"] == "revealed"


def test_an_unrevealed_head_blocks_the_queue_until_it_lapses(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    sponsor = actors[0]
    ghost, ready = Hunt("ghost", actors[1]), Hunt("ready", actors[2], "typo_t1")
    file_claim(contract, direct_vm, sponsor, ghost)
    file_claim(contract, direct_vm, sponsor, ready)
    reveal(contract, direct_vm, sponsor, ready, 1)
    serve(direct_vm, [ghost, ready])
    with direct_vm.expect_revert("An earlier claim must be settled first"):
        review_claim(contract, direct_vm, sponsor, 1, sponsor)
    direct_vm.warp(at(claim_of(contract, sponsor, 0)["reveal_due"]))
    direct_vm.sender = actors[7]
    contract.lapse_claim(addr(sponsor), BOUNTY_ID, 0)
    review_claim(contract, direct_vm, sponsor, 1, actors[7])
    assert claim_of(contract, sponsor, 1)["status"] == "accepted"


def test_review_requires_a_revealed_claim(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    file_claim(contract, direct_vm, actors[0], Hunt("sealed", actors[1]))
    with direct_vm.expect_revert("Claim is not awaiting review"):
        review_claim(contract, direct_vm, actors[0], 0, actors[0])
    with direct_vm.expect_revert("Claim not found"):
        review_claim(contract, direct_vm, actors[0], 5, actors[0])


def test_the_queue_head_follows_settled_claims(direct_vm, direct_deploy, actors):
    contract = _bounty(direct_vm, direct_deploy, actors)
    sponsor = actors[0]
    hunts = [Hunt("a", actors[1]), Hunt("b", actors[2], "typo_t1"), Hunt("c", actors[3], "invalid")]
    for hunt in hunts:
        file_claim(contract, direct_vm, sponsor, hunt)
    for seq, hunt in enumerate(hunts):
        reveal(contract, direct_vm, sponsor, hunt, seq)
    serve(direct_vm, hunts)
    heads = []
    for seq in range(3):
        review_claim(contract, direct_vm, sponsor, seq, sponsor)
        heads.append(bounty_of(contract, sponsor)["queue_head"])
        direct_vm.warp(at(NOW_TS + 60 + 600 * (seq + 1)))
    assert heads == [1, 2, 3]
    assert close is not None
