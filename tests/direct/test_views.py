"""Read-only views: bundle, listing, standing, info and not-found behaviour."""

import pytest

from tests.direct.support import (
    BOUNTY_ID, BRIEF, BUDGET, NOW_TS, STAKE, Hunt, addr, at, bounty_of, deploy, file_claim,
    open_bounty, review_claim, reveal, run_to_review,
)


def test_the_bundle_returns_bounty_claims_and_findings_in_one_read(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    sponsor = actors[0]
    hunts = [Hunt("a", actors[1], "boil_t2"), Hunt("b", actors[2], "dup1"),
             Hunt("c", actors[3], "capacity_t2")]
    run_to_review(contract, direct_vm, sponsor, hunts)
    for seq in range(3):
        review_claim(contract, direct_vm, sponsor, seq, sponsor)
        direct_vm.warp(at(NOW_TS + 60 + 600 * (seq + 1)))
    bundle = contract.get_bounty_bundle(addr(sponsor), BOUNTY_ID)
    assert bundle["bounty"]["claim_count"] == 3 and bundle["bounty"]["queue_head"] == 3
    assert [c["status"] for c in bundle["claims"]] == ["accepted", "duplicate", "accepted"]
    assert [f["number"] for f in bundle["findings"]] == [1, 3]
    assert contract.get_findings(addr(sponsor), BOUNTY_ID)["entries"] == bundle["findings"]
    assert [c["number"] for c in bundle["claims"]] == [1, 2, 3]
    assert "brief_text" not in bundle["bounty"], "the bulky brief is served by get_brief only"


def test_the_brief_view_returns_the_pinned_snapshot(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    open_bounty(contract, direct_vm, actors[0])
    brief = contract.get_brief(addr(actors[0]), BOUNTY_ID)
    assert brief["brief_text"].encode() == BRIEF


def test_listing_is_newest_first_and_paginated(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    for index in range(5):
        open_bounty(contract, direct_vm, actors[index % 3], f"b{index}")
    first = contract.list_bounties(0, 2)
    assert first["total"] == 5 and first["has_more"] is True
    assert [e["bounty_id"] for e in first["entries"]] == ["b4", "b3"]
    second = contract.list_bounties(2, 2)
    assert [e["bounty_id"] for e in second["entries"]] == ["b2", "b1"] and second["has_more"] is True
    last = contract.list_bounties(4, 2)
    assert [e["bounty_id"] for e in last["entries"]] == ["b0"] and last["has_more"] is False
    assert contract.list_bounties(5, 2) == {"total": 5, "offset": 5, "entries": [], "has_more": False}
    assert contract.list_bounties(99, 2)["entries"] == []
    assert contract.list_bounties(0, 0)["entries"] == []


def test_listing_pages_are_capped(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    for index in range(22):
        open_bounty(contract, direct_vm, actors[0], f"b{index}", budget=10**15, stake=10**14,
                    max_claims=1)
    page = contract.list_bounties(0, 1000)
    assert len(page["entries"]) == 20 and page["has_more"] is True
    entry = page["entries"][0]
    assert entry["bounty_id"] == "b21" and entry["status"] == "open"
    assert entry["budget_wei"] == 10**15 and entry["claim_count"] == 0


def test_standing_is_zero_for_strangers_and_tracks_both_roles(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    stranger = contract.get_standing(addr(actors[9]))
    assert stranger["owner"] == addr(actors[9]).lower()
    assert all(value == 0 for key, value in stranger.items() if key != "owner")
    sponsor = actors[0]
    hunts = [Hunt("a", actors[1], "boil_t2"), Hunt("b", actors[2], "invalid")]
    run_to_review(contract, direct_vm, sponsor, hunts)
    review_claim(contract, direct_vm, sponsor, 0, sponsor)
    direct_vm.warp(at(NOW_TS + 600))
    review_claim(contract, direct_vm, sponsor, 1, sponsor)
    mine = contract.get_standing(addr(sponsor))
    assert mine["bounties_opened"] == 1 and mine["claims_received"] == 2
    assert mine["forfeits_collected_wei"] == STAKE and mine["claims_filed"] == 0
    assert mine["rewards_paid_wei"] == 9 * 10**14 and mine["budget_escrowed_wei"] == BUDGET
    assert contract.get_standing(addr(actors[2]))["claims_rejected"] == 1


def test_info_describes_the_contract(direct_vm, direct_deploy):
    contract = deploy(direct_vm, direct_deploy)
    info = contract.get_info()
    assert info["name"] == "Waymark" and info["version"] == "0.4.0"
    assert info["minimum_confidence"] == 80 and info["max_claims_limit"] == 16
    assert info["duplicate_forfeit_bps"] == 2500
    assert {"ai_brief_audit", "semantic_dedup", "ai_findings_index"} <= set(info["features"])


@pytest.mark.parametrize("call", [
    lambda c, s: c.get_bounty(addr(s), "missing"),
    lambda c, s: c.get_brief(addr(s), "missing"),
    lambda c, s: c.get_findings(addr(s), "missing"),
    lambda c, s: c.get_bounty_bundle(addr(s), "missing"),
    lambda c, s: c.get_claim(addr(s), BOUNTY_ID, 0),
    lambda c, s: c.get_bounty("0x1234", BOUNTY_ID),
    lambda c, s: c.get_standing("nope"),
])
def test_views_reject_unknown_or_malformed_references(direct_vm, direct_deploy, actors, call):
    contract = deploy(direct_vm, direct_deploy)
    open_bounty(contract, direct_vm, actors[0])
    with direct_vm.expect_revert():
        call(contract, actors[0])


def test_get_claim_rejects_an_index_past_the_end(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    open_bounty(contract, direct_vm, actors[0])
    direct_vm.warp(at(NOW_TS + 60))
    file_claim(contract, direct_vm, actors[0], Hunt("a", actors[1]))
    with direct_vm.expect_revert("Claim not found"):
        contract.get_claim(addr(actors[0]), BOUNTY_ID, 1)
    assert bounty_of(contract, actors[0])["claim_count"] == 1
    assert reveal is not None
