"""Equivalence rules: what a validator must reproduce to agree with the leader."""

import json

import pytest

from tests.direct.support import (
    BOUNTY_ID, BRIEF, BRIEF_URL, FAITHFUL_HEAD, NOW_TS, REVIEW_HEAD, Hunt, addr, at, claim_of,
    deploy, digest, file_claim, open_bounty, review, review_claim, reveal, run_to_review, serve,
    VERDICTS,
)


def _leader(direct_vm, direct_deploy, actors, leader_verdict, hunts_before=()):
    """Run the leader's review of the last claim; earlier claims are accepted first."""
    contract = deploy(direct_vm, direct_deploy)
    subject = Hunt("subject", actors[1 + len(hunts_before)], leader_verdict)
    everyone = list(hunts_before) + [subject]
    run_to_review(contract, direct_vm, actors[0], everyone)
    for seq in range(len(everyone)):
        review_claim(contract, direct_vm, actors[0], seq, actors[0])
        direct_vm.warp(at(NOW_TS + 60 + 600 * (seq + 1)))
    return contract, subject


def _validator_sees(direct_vm, hunt, verdict, faithful="yes", web=None, brief=BRIEF):
    direct_vm.clear_mocks()
    direct_vm.mock_web(BRIEF_URL, {"status": 200, "body": brief})
    direct_vm.mock_web(hunt.url, {"status": 200, "body": hunt.content})
    for url, response in (web or {}).items():
        direct_vm.mock_web(url, response)
    if verdict is not None:
        direct_vm.mock_llm(REVIEW_HEAD, json.dumps(verdict))
    if faithful is not None:
        direct_vm.mock_llm(FAITHFUL_HEAD, json.dumps({"faithful": faithful}))


# ------------------------------------------------------------------------ accepted


def test_same_acceptance_with_different_prose_and_confidence_agrees(direct_vm, direct_deploy, actors):
    _, hunt = _leader(direct_vm, direct_deploy, actors, "boil_t2")
    _validator_sees(direct_vm, hunt, review(confidence=81, title="Other words entirely",
                                            rationale="Different explanation."))
    assert direct_vm.run_validator() is True


@pytest.mark.parametrize("leader,validator,agrees", [
    (2, 2, True), (2, 1, True), (2, 3, True), (1, 2, True), (3, 2, True),
    (1, 3, False), (3, 1, False),
])
def test_severity_gets_exactly_one_tier_of_slack(
    direct_vm, direct_deploy, actors, leader, validator, agrees
):
    _, hunt = _leader(direct_vm, direct_deploy, actors, review(tier=leader))
    _validator_sees(direct_vm, hunt, review(tier=validator))
    assert direct_vm.run_validator() is agrees


@pytest.mark.parametrize("verdict", [
    review(duplicate_of=0, validity="invalid"),
    review(attempt="yes"),
    review(validity="unclear"),
    review(confidence=50),
    review(attempt="unclear"),
])
def test_an_acceptance_is_not_confirmed_by_any_other_outcome(
    direct_vm, direct_deploy, actors, verdict
):
    _, hunt = _leader(direct_vm, direct_deploy, actors, "boil_t2")
    _validator_sees(direct_vm, hunt, verdict)
    assert direct_vm.run_validator() is False


@pytest.mark.parametrize("faithful", ["no", "unclear", "YES!", "", None])
def test_a_reward_needs_the_validators_second_opinion_on_the_fingerprint(
    direct_vm, direct_deploy, actors, faithful
):
    _, hunt = _leader(direct_vm, direct_deploy, actors, "boil_t2")
    _validator_sees(direct_vm, hunt, review(), faithful=faithful)
    assert direct_vm.run_validator() is False


def test_the_faithfulness_answer_is_case_and_space_tolerant(direct_vm, direct_deploy, actors):
    _, hunt = _leader(direct_vm, direct_deploy, actors, "boil_t2")
    _validator_sees(direct_vm, hunt, review(), faithful=" Yes ")
    assert direct_vm.run_validator() is True


def test_a_json_boolean_true_counts_as_a_yes_but_false_does_not(direct_vm, direct_deploy, actors):
    _, hunt = _leader(direct_vm, direct_deploy, actors, "boil_t2")
    _validator_sees(direct_vm, hunt, review(), faithful=None)
    direct_vm.mock_llm(FAITHFUL_HEAD, json.dumps({"faithful": True}))
    assert direct_vm.run_validator() is True
    _validator_sees(direct_vm, hunt, review(), faithful=None)
    direct_vm.mock_llm(FAITHFUL_HEAD, json.dumps({"faithful": False}))
    assert direct_vm.run_validator() is False


def test_a_malformed_faithfulness_answer_is_not_a_yes(direct_vm, direct_deploy, actors):
    _, hunt = _leader(direct_vm, direct_deploy, actors, "boil_t2")
    _validator_sees(direct_vm, hunt, review(), faithful=None)
    direct_vm.mock_llm(FAITHFUL_HEAD, json.dumps(["yes"]))
    assert direct_vm.run_validator() is False


def test_the_faithfulness_check_sees_the_report_and_the_leaders_record(
    direct_vm, direct_deploy, actors, prompts
):
    _, hunt = _leader(direct_vm, direct_deploy, actors, "boil_t2")
    _validator_sees(direct_vm, hunt, review())
    assert direct_vm.run_validator() is True
    prompt = [p for p in prompts if "faithfully summarizes" in p][-1]
    assert "REPORT-SUBJECT" in prompt
    assert "title: Boiling point is wrong" in prompt
    assert "where: Water boils at 90 degrees Celsius at sea level." in prompt
    assert "not an unrelated passage" in prompt


def test_non_rewarding_outcomes_need_no_faithfulness_check(
    direct_vm, direct_deploy, actors, prompts
):
    _, hunt = _leader(direct_vm, direct_deploy, actors, "invalid")
    _validator_sees(direct_vm, hunt, review(validity="invalid"), faithful=None)
    assert direct_vm.run_validator() is True
    assert not [p for p in prompts if "faithfully summarizes" in p]


# ----------------------------------------------------------------------- duplicates


def _two_accepted():
    return [Hunt("first", None, "boil_t2"), Hunt("second", None, "capacity_t2")]


def _prior(actors):
    first = Hunt("first", actors[1], "boil_t2")
    second = Hunt("second", actors[2], "capacity_t2")
    return [first, second]


def test_a_duplicate_is_confirmed_by_the_same_pointer_whatever_the_prose(
    direct_vm, direct_deploy, actors
):
    _, hunt = _leader(direct_vm, direct_deploy, actors, review(duplicate_of=2), _prior(actors))
    _validator_sees(direct_vm, hunt, review(duplicate_of=2, rationale="Same as the capacity issue."),
                    faithful="no")  # no fingerprint is recorded for a duplicate
    assert direct_vm.run_validator() is True


def test_a_duplicate_is_not_confirmed_by_a_different_pointer(direct_vm, direct_deploy, actors):
    _, hunt = _leader(direct_vm, direct_deploy, actors, review(duplicate_of=2), _prior(actors))
    _validator_sees(direct_vm, hunt, review(duplicate_of=1))
    assert direct_vm.run_validator() is False


@pytest.mark.parametrize("verdict", [
    review(tier=2, title="New", cause="New cause", locus="Engines may be refuelled while passengers are on board."),
    review(validity="invalid"), review(attempt="yes"), review(validity="unclear"),
])
def test_a_duplicate_is_not_confirmed_by_a_different_outcome(
    direct_vm, direct_deploy, actors, verdict
):
    _, hunt = _leader(direct_vm, direct_deploy, actors, review(duplicate_of=1), _prior(actors))
    _validator_sees(direct_vm, hunt, verdict)
    assert direct_vm.run_validator() is False


def test_an_acceptance_is_not_confirmed_by_a_duplicate_verdict(direct_vm, direct_deploy, actors):
    _, hunt = _leader(direct_vm, direct_deploy, actors, review(
        title="Fuel", cause="Fire hazard", locus="Engines may be refuelled while passengers are on board."),
        _prior(actors))
    _validator_sees(direct_vm, hunt, review(duplicate_of=1))
    assert direct_vm.run_validator() is False


# ------------------------------------------------------------- non-rewarding outcomes


@pytest.mark.parametrize("leader,agree,disagree", [
    ("invalid", [review(validity="invalid", rationale="x")], [review(), review(attempt="yes"),
                                                               review(validity="unclear")]),
    ("injection", [review(attempt="yes", rationale="steering")], [review(), review(validity="invalid")]),
    ("unclear", [review(confidence=50), review(validity="unclear")], [review(), review(validity="invalid"),
                                                                       review(attempt="yes")]),
])
def test_non_rewarding_outcomes_need_the_same_outcome(
    direct_vm, direct_deploy, actors, leader, agree, disagree
):
    _, hunt = _leader(direct_vm, direct_deploy, actors, leader)
    for verdict in agree:
        _validator_sees(direct_vm, hunt, verdict)
        assert direct_vm.run_validator() is True
    for verdict in disagree:
        _validator_sees(direct_vm, hunt, verdict)
        assert direct_vm.run_validator() is False


# ------------------------------------------------------------------ evidence and failures


def test_validator_rejects_an_analysis_when_it_cannot_reach_the_report(
    direct_vm, direct_deploy, actors
):
    _, hunt = _leader(direct_vm, direct_deploy, actors, "boil_t2")
    _validator_sees(direct_vm, hunt, review(), web={hunt.url: {"status": 503, "body": b""}})
    assert direct_vm.run_validator() is False


def test_validator_rejects_an_analysis_when_its_copy_of_the_report_differs(
    direct_vm, direct_deploy, actors
):
    _, hunt = _leader(direct_vm, direct_deploy, actors, "boil_t2")
    _validator_sees(direct_vm, hunt, review(), web={hunt.url: {"status": 200, "body": hunt.content + b"!"}})
    assert direct_vm.run_validator() is False


def test_validator_rejects_an_analysis_when_its_model_output_is_unusable(
    direct_vm, direct_deploy, actors
):
    _, hunt = _leader(direct_vm, direct_deploy, actors, "boil_t2")
    _validator_sees(direct_vm, hunt, None)
    direct_vm.mock_llm(REVIEW_HEAD, "garbage")
    assert direct_vm.run_validator() is False


def test_validator_rejects_an_analysis_whose_quote_it_cannot_anchor(direct_vm, direct_deploy, actors):
    _, hunt = _leader(direct_vm, direct_deploy, actors, "boil_t2")
    _validator_sees(direct_vm, hunt, review(locus="an invented passage about nothing"))
    assert direct_vm.run_validator() is False


def test_a_hash_mismatch_is_confirmed_only_by_the_same_hash_mismatch(
    direct_vm, direct_deploy, actors
):
    contract = deploy(direct_vm, direct_deploy)
    cheat = Hunt("cheat", actors[1], committed_hash=digest(b"promised"))
    run_to_review(contract, direct_vm, actors[0], [cheat])
    review_claim(contract, direct_vm, actors[0], 0, actors[0])
    assert claim_of(contract, actors[0], 0)["status"] == "disqualified"
    _validator_sees(direct_vm, cheat, None)  # the validator fetches the same wrong bytes
    assert direct_vm.run_validator() is True
    _validator_sees(direct_vm, cheat, None,
                    web={cheat.url: {"status": 200, "body": b"promised"}})  # hash matches there
    assert direct_vm.run_validator() is False
    _validator_sees(direct_vm, cheat, None, web={cheat.url: {"status": 503, "body": b""}})
    assert direct_vm.run_validator() is False


def test_a_failure_is_confirmed_by_any_failure_and_by_nothing_else(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    hunt = Hunt("subject", actors[1], "boil_t2")
    run_to_review(contract, direct_vm, actors[0], [hunt])
    direct_vm.mock_web(hunt.url, {"status": 503, "body": b""})
    review_claim(contract, direct_vm, actors[0], 0, actors[0])
    assert claim_of(contract, actors[0], 0)["reason"] == "report_unavailable"
    _validator_sees(direct_vm, hunt, review(), web={hunt.url: {"status": 404, "body": b""}})
    assert direct_vm.run_validator() is True
    _validator_sees(direct_vm, hunt, review())  # the validator can reach it: it would decide
    assert direct_vm.run_validator() is False


def test_a_malformed_leader_is_confirmed_by_a_validator_that_is_also_confused(
    direct_vm, direct_deploy, actors
):
    contract = deploy(direct_vm, direct_deploy)
    hunt = Hunt("subject", actors[1], "boil_t2")
    run_to_review(contract, direct_vm, actors[0], [hunt])
    _validator_sees(direct_vm, hunt, None)  # replaces the helpful mocks of run_to_review
    direct_vm.mock_llm(REVIEW_HEAD, "garbage")
    review_claim(contract, direct_vm, actors[0], 0, actors[0])
    assert claim_of(contract, actors[0], 0)["reason"] == "malformed_or_unavailable_model_output"
    _validator_sees(direct_vm, hunt, None)
    direct_vm.mock_llm(REVIEW_HEAD, json.dumps({"nonsense": True}))
    assert direct_vm.run_validator() is True
    _validator_sees(direct_vm, hunt, review())
    assert direct_vm.run_validator() is False
