"""close_bounty: who may close, when, and what is swept and returned."""

import pytest

from tests.direct.support import (
    BOUNTY_ID, BUDGET, HOUR, HUNT_UNTIL, NOW_TS, REVEAL_WINDOW, STAKE, TIER_BPS, Hunt, addr, at,
    bounty_of, check_books, claim_of, close, credit, deploy, file_claim, open_bounty, review_claim,
    reveal, run_to_review,
)

T2 = BUDGET * TIER_BPS[1] // 10_000


def test_the_sponsor_can_cancel_a_bounty_without_claims_at_any_time(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    open_bounty(contract, direct_vm, actors[0])
    direct_vm.warp(at(NOW_TS + 30))
    close(contract, direct_vm, actors[0], actors[0])
    bounty = bounty_of(contract, actors[0])
    assert bounty["status"] == "closed" and bounty["settlement"] == "no_reward_paid_budget_returned"
    assert bounty["remaining_wei"] == 0 and bounty["returned_wei"] == BUDGET
    assert credit(contract, actors[0]) == BUDGET
    assert contract.get_accounting()["total_locked_budgets"] == 0
    assert contract.get_standing(addr(actors[0]))["bounties_closed"] == 1


def test_a_stranger_cannot_cancel_early(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    open_bounty(contract, direct_vm, actors[0])
    with direct_vm.expect_revert("cannot be closed yet"):
        close(contract, direct_vm, actors[5], actors[0])
    assert bounty_of(contract, actors[0])["status"] == "open"


def test_anyone_can_close_an_empty_bounty_after_the_hunt(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    open_bounty(contract, direct_vm, actors[0])
    direct_vm.warp(at(HUNT_UNTIL))
    close(contract, direct_vm, actors[5], actors[0])
    assert credit(contract, actors[0]) == BUDGET


def test_the_sponsor_cannot_cancel_once_a_claim_exists(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    open_bounty(contract, direct_vm, actors[0])
    direct_vm.warp(at(NOW_TS + 60))
    file_claim(contract, direct_vm, actors[0], Hunt("a", actors[1]))
    with direct_vm.expect_revert("cannot be closed yet"):
        close(contract, direct_vm, actors[0], actors[0])


def test_a_settled_queue_still_waits_for_the_hunting_deadline(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    hunt = Hunt("a", actors[1], "boil_t2")
    run_to_review(contract, direct_vm, actors[0], [hunt])
    review_claim(contract, direct_vm, actors[0], 0, actors[0])
    with direct_vm.expect_revert("cannot be closed yet"):
        close(contract, direct_vm, actors[5], actors[0])
    direct_vm.warp(at(HUNT_UNTIL))
    close(contract, direct_vm, actors[5], actors[0])
    bounty = bounty_of(contract, actors[0])
    assert bounty["status"] == "closed" and bounty["settlement"] == "rewards_paid_remainder_returned"
    assert bounty["paid_wei"] == T2 and bounty["returned_wei"] == BUDGET - T2
    assert credit(contract, actors[0]) == BUDGET - T2
    assert credit(contract, actors[1]) == T2 + STAKE
    check_books(contract, [actors[0], actors[1]], [(actors[0], BOUNTY_ID)])


def test_an_unsettled_queue_blocks_closing_until_the_review_window_ends(
    direct_vm, direct_deploy, actors
):
    contract = deploy(direct_vm, direct_deploy)
    hunt = Hunt("a", actors[1], "boil_t2")
    run_to_review(contract, direct_vm, actors[0], [hunt])
    direct_vm.warp(at(HUNT_UNTIL + 5 * HOUR))
    with direct_vm.expect_revert("cannot be closed yet"):
        close(contract, direct_vm, actors[5], actors[0])
    review_until = bounty_of(contract, actors[0])["review_until"]
    direct_vm.warp(at(review_until - 1))
    with direct_vm.expect_revert("cannot be closed yet"):
        close(contract, direct_vm, actors[5], actors[0])
    direct_vm.warp(at(review_until))
    close(contract, direct_vm, actors[5], actors[0])
    claim = claim_of(contract, actors[0], 0)
    assert claim["status"] == "unreviewed" and claim["outcome"] == "unreviewed_stake_refunded"
    assert claim["reason"] == "review_window_ended"
    assert credit(contract, actors[1]) == STAKE and credit(contract, actors[0]) == BUDGET


def test_closing_after_the_window_sweeps_sealed_and_unreviewed_claims(
    direct_vm, direct_deploy, actors
):
    contract = deploy(direct_vm, direct_deploy)
    sponsor = actors[0]
    open_bounty(contract, direct_vm, sponsor)
    direct_vm.warp(at(NOW_TS + 60))
    ghost, waiting = Hunt("ghost", actors[1]), Hunt("waiting", actors[2])
    file_claim(contract, direct_vm, sponsor, ghost)
    file_claim(contract, direct_vm, sponsor, waiting)
    reveal(contract, direct_vm, sponsor, waiting, 1)
    direct_vm.warp(at(bounty_of(contract, sponsor)["review_until"]))
    close(contract, direct_vm, actors[9], sponsor)
    assert claim_of(contract, sponsor, 0)["status"] == "lapsed"
    assert claim_of(contract, sponsor, 1)["status"] == "unreviewed"
    assert credit(contract, sponsor) == BUDGET + STAKE  # budget back plus the ghost's stake
    assert credit(contract, actors[1]) == 0 and credit(contract, actors[2]) == STAKE
    assert contract.get_accounting()["total_locked_stakes"] == 0
    assert contract.get_accounting()["total_locked_budgets"] == 0
    check_books(contract, [sponsor, actors[1], actors[2]], [(sponsor, BOUNTY_ID)])


def test_an_exhausted_bounty_can_be_closed_before_the_deadline_once_settled(
    direct_vm, direct_deploy, actors
):
    contract = deploy(direct_vm, direct_deploy)
    hunt = Hunt("a", actors[1], "boil_t3")
    run_to_review(contract, direct_vm, actors[0], [hunt], bps=(10000, 10000, 10000))
    review_claim(contract, direct_vm, actors[0], 0, actors[0])
    assert bounty_of(contract, actors[0])["remaining_wei"] == 0
    close(contract, direct_vm, actors[5], actors[0])
    bounty = bounty_of(contract, actors[0])
    assert bounty["status"] == "closed" and bounty["returned_wei"] == 0
    assert credit(contract, actors[0]) == 0


def test_a_bounty_closes_only_once_and_then_refuses_everything(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    hunt = Hunt("a", actors[1], "boil_t2")
    open_bounty(contract, direct_vm, actors[0])
    direct_vm.warp(at(NOW_TS + 60))
    close(contract, direct_vm, actors[0], actors[0])
    with direct_vm.expect_revert("Bounty is not open"):
        close(contract, direct_vm, actors[0], actors[0])
    with direct_vm.expect_revert("Hunting is closed"):
        file_claim(contract, direct_vm, actors[0], hunt)
    assert credit(contract, actors[0]) == BUDGET


def test_closing_a_bounty_with_a_filed_claim_makes_reveal_and_lapse_impossible(
    direct_vm, direct_deploy, actors
):
    contract = deploy(direct_vm, direct_deploy)
    sponsor = actors[0]
    open_bounty(contract, direct_vm, sponsor)
    direct_vm.warp(at(NOW_TS + 60))
    hunt = Hunt("a", actors[1])
    file_claim(contract, direct_vm, sponsor, hunt)
    direct_vm.warp(at(bounty_of(contract, sponsor)["review_until"]))
    close(contract, direct_vm, sponsor, sponsor)
    with direct_vm.expect_revert("Claim cannot be revealed"):
        reveal(contract, direct_vm, sponsor, hunt, 0)
    direct_vm.sender = actors[3]
    with direct_vm.expect_revert("Claim cannot lapse"):
        contract.lapse_claim(addr(sponsor), BOUNTY_ID, 0)


def test_closing_an_unknown_bounty_is_rejected(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    with direct_vm.expect_revert("Bounty not found"):
        close(contract, direct_vm, actors[0], actors[0])


def test_everything_can_be_withdrawn_after_a_full_lifecycle(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    sponsor = actors[0]
    hunts = [Hunt("a", actors[1], "boil_t2"), Hunt("b", actors[2], "dup1"),
             Hunt("c", actors[3], "invalid"), Hunt("d", actors[4], "capacity_t2")]
    run_to_review(contract, direct_vm, sponsor, hunts)
    for seq in range(len(hunts)):
        review_claim(contract, direct_vm, sponsor, seq, sponsor)
        direct_vm.warp(at(NOW_TS + 60 + 400 * (seq + 1)))
    direct_vm.warp(at(HUNT_UNTIL))
    close(contract, direct_vm, sponsor, sponsor)
    everyone = [sponsor] + [h.who for h in hunts]
    check_books(contract, everyone, [(sponsor, BOUNTY_ID)])
    deposited = BUDGET + 4 * STAKE
    assert contract.get_accounting()["total_credits"] == deposited
    for who in everyone:
        direct_vm.sender = who
        if credit(contract, who):
            contract.withdraw_credit()
    accounting = contract.get_accounting()
    assert accounting["total_credits"] == 0 and accounting["accounted_liabilities"] == 0
