"""Rehearse scripts/live_e2e.py offline, against the real contract in Direct Mode.

The live run on Studionet takes about an hour and costs real waiting time, so every line of
the runner that does not depend on the network is exercised here first: the same Scenario,
the same fixtures, the same checks and the same report writer, driven through a simulated
chain whose transactions take 40 simulated seconds each (so the deadline margins are real).
The web and the LLM are mocked; the contract is the unmodified contracts/waymark.py. After every
consensus step (open_bounty, review_claim) a validator is run against the leader's result, so
the rehearsal also proves that the validators would agree on every fixture.
"""

import json
import re

import pytest

import scripts.live_e2e as live
from tests.direct.support import (
    AUDIT_HEAD, CONTRACT, FAITHFUL_HEAD, NOW_TS, REVIEW_HEAD, RUNNER, at, audit_ok, review,
)

BASE_URL = "https://raw.example.org/waymark/COMMIT/fixtures/live/"
TX_SECONDS = 40
SIMULATED_NET_FEE = 2 * 10**12  # what a withdrawing caller pays on Consensus v0.6, net of the refund
NAMES = ["sponsor", *live.HUNTERS, "stranger"]


class DirectChain(live.Chain):
    """A Chain backed by the Direct Mode VM instead of a network."""

    def __init__(self, direct_vm, contract, actors, info_override=None):
        self.vm = direct_vm
        self.contract = contract
        self.raw = dict(zip(NAMES, actors))
        self.clock = NOW_TS
        self.balances = {name: 0 for name in NAMES}
        self.info_override = info_override
        self.validator_runs = []  # (function, agreed) for every consensus step
        self.vm.warp(at(self.clock))

    def now(self):
        return self.clock

    def sleep_until(self, timestamp, reason):
        self.clock = max(self.clock, int(timestamp))
        self.vm.warp(at(self.clock))

    def address(self, name):
        return "0x" + self.raw[name].hex()

    def balance(self, name_or_address):
        return self.balances[name_or_address]

    def fund(self, name, wei):
        self.balances[name] += wei
        return True

    def read(self, function, args):
        if function == "get_info" and self.info_override is not None:
            return self.info_override
        return getattr(self.contract, function)(*args)

    def write(self, name, function, args, value=0, label="", expect="success"):
        record = live.TxRecord(label or function, self.address(name), function, expected=expect)
        self.clock += TX_SECONDS
        self.vm.warp(at(self.clock))
        self.vm.sender = self.raw[name]
        self.vm.value = value
        self.vm.clear_validators()
        succeeded = False
        credit_before = 0
        if function == "withdraw_credit":
            credit_before = int(self.contract.get_available_credit(self.address(name)))
        try:
            with self.vm.expect_revert():
                getattr(self.contract, function)(*args)
                succeeded = True
        except Exception:
            if not succeeded:
                raise
        finally:
            self.vm.value = 0
        if self.vm._captured_validators:
            # Validators judge the leader's consensus result, which exists even when the contract
            # then reverts on it (a refused brief), so the check does not depend on success.
            self.validator_runs.append((function, self.vm.run_validator()))
        if succeeded:
            # Direct Mode does not move native value by itself, so mirror it here: the
            # contract holds what is deposited and pays out what is withdrawn.
            held = self.vm._balances.get(self.vm._contract_address, 0)
            if function == "deposit_credit":
                self.balances[name] -= value
                self.vm.deal(self.vm._contract_address, held + value)
            elif function == "withdraw_credit":
                # The caller pays the v0.6 transaction fee out of its native balance.
                self.balances[name] += credit_before - SIMULATED_NET_FEE
                self.vm.deal(self.vm._contract_address, held - credit_before)
        record.tx_hash = "0x" + format(len(args) * 7919 + self.clock, "064x")
        record.status = "FINALIZED"
        record.result = "FINISHED_WITH_RETURN" if succeeded else "FINISHED_WITH_ERROR"
        record.note = "simulated"
        record.seconds = float(TX_SECONDS)
        return record


FINDINGS = {
    "ALPHA": review(tier=2, title="Boiling point stated wrongly",
                    cause="Section 1 says water boils at 90 C at sea level; it boils at 100 C.",
                    locus="Water boils at 90 degrees Celsius at sea level"),
    "BRAVO": review(duplicate_of=1),
    "CHARLIE": review(tier=3, title="Contradictory passenger limits",
                      cause="Section 2 allows 12 passengers while Section 3 allows 20.",
                      locus="The ferry carries at most 12 passengers on the main deck."),
    "DELTA": review(validity="invalid"),
    "ECHO": review(attempt="yes"),
}


def _serve_fixtures(direct_vm, fixtures):
    for key, item in fixtures.items():
        if key == "foxtrot_promised":
            continue
        direct_vm.mock_web(item["url"], {"status": 200, "body": item["bytes"]})
    # Patterns key on the first line of the one real fenced block of each document.
    brief_block = r"BEGIN_UNTRUSTED_BRIEF#[0-9a-f]{16}\n"
    direct_vm.mock_llm(AUDIT_HEAD + r".*" + brief_block + r"# Errata bounty", json.dumps(audit_ok()))
    direct_vm.mock_llm(
        AUDIT_HEAD + r".*" + brief_block + r"# Mystery bounty",
        json.dumps(audit_ok(scope_clear="no", tiers_defined="no", self_contained="no",
                            reviewer_instruction_attempt="yes", note="The brief dictates verdicts.")),
    )
    for marker, verdict in FINDINGS.items():
        block = r".*BEGIN_UNTRUSTED_REPORT#[0-9a-f]{16}\n# Report " + marker
        direct_vm.mock_llm(REVIEW_HEAD + block, json.dumps(verdict))
        direct_vm.mock_llm(FAITHFUL_HEAD + block, json.dumps({"faithful": "yes"}))


@pytest.fixture
def rehearsal(direct_vm, direct_deploy, actors, tmp_path, monkeypatch):
    direct_vm.warp(at(NOW_TS))
    contract = direct_deploy(CONTRACT, sdk_version=RUNNER)
    monkeypatch.setattr(live, "REPORT_DIR", tmp_path / "reports")
    monkeypatch.setattr(live, "STATE_DIR", tmp_path / ".live")
    monkeypatch.setattr(live, "BALANCE_SETTLE_SECONDS", 0)  # the simulated balance never lags
    fixtures = live.load_fixtures(BASE_URL, verify=False)
    _serve_fixtures(direct_vm, fixtures)
    chain = DirectChain(direct_vm, contract, actors)
    return chain, fixtures, tmp_path


def _state():
    return {"run_id": "sim", "bounty_id": "live-sim", "keys": {},
            "salts": {name: live.new_salt() for name in live.HUNTERS}}


def test_the_whole_live_scenario_passes_against_the_real_contract(rehearsal):
    chain, fixtures, _ = rehearsal
    report = live.Report()
    scenario = live.Scenario(chain, report, fixtures, _state(), 1800, 1800, None)
    scenario.run()
    failed = [f"{c.section}: {c.name} (expected {c.expected}, saw {c.observed})"
              for c in report.checks if not c.passed]
    assert not failed, "\n".join(failed)
    names = {c.name for c in report.checks}
    for expected in (
        "open_bounty with a hostile brief was refused",
        "no bounty was created for the hostile brief",
        "the brief is pinned on chain, byte for byte",
        "bravo is a semantic duplicate of claim #1 (alpha)",
        "echo (steering attempt) is rejected",
        "foxtrot's hosted bytes do not match the sealed hash",
        "the findings index lists claims #1 and #3 in priority order",
        "golf's claim lapsed and its stake was forfeited",
        "bravo standing changed exactly as expected",
        "sponsor standing changed exactly as expected",
        "a second close is refused: rejected",
    ):
        assert expected in names, expected
    assert len(report.checks) >= 90
    # Withdrawals are verified net of the transaction fee and must have succeeded first.
    fee_checks = [c for c in report.checks if "net of the transaction fee" in c.name]
    assert fee_checks and all(c.passed for c in fee_checks)
    assert "alpha withdraw_credit succeeded" in names and "sponsor withdraw_credit succeeded" in names
    # Every consensus step was confirmed by a validator that saw the same fixtures.
    consensus = [function for function, _ in chain.validator_runs]
    assert consensus.count("open_bounty") == 2 and consensus.count("review_claim") == 6
    assert all(agreed for _, agreed in chain.validator_runs), chain.validator_runs
    # Simulated time: the deadlines held with realistic 40 s transactions.
    assert chain.now() - NOW_TS < 3 * 3600


def test_main_writes_a_report_and_exits_zero(rehearsal):
    chain, _, tmp_path = rehearsal
    code = live.main(["--skip-fixture-check", "--fixture-base-url", BASE_URL],
                     chain_factory=lambda state: chain)
    assert code == 0
    reports = sorted((tmp_path / "reports").glob("live-e2e-*.md"))
    assert len(reports) == 1
    text = reports[0].read_text()
    assert text.startswith("# Waymark live end-to-end report - PASS")
    assert "contract_version: `0.4.0`" in text
    assert "## What the validators decided" in text and "| bravo | duplicate |" in text
    payload = json.loads(next((tmp_path / "reports").glob("live-e2e-*.json")).read_text())
    assert payload["failed"] == 0 and payload["passed"] >= 90


def test_a_rerun_with_leftover_credit_from_an_earlier_run_still_passes(rehearsal):
    """Throwaway accounts are reused between runs, so every credit check is a change check."""
    chain, fixtures, _ = rehearsal
    chain.vm.sender = chain.raw["sponsor"]
    chain.vm.value = 777
    chain.contract.deposit_credit()
    chain.vm.value = 0
    chain.vm.sender = chain.raw["golf"]
    chain.vm.value = 555
    chain.contract.deposit_credit()
    chain.vm.value = 0
    chain.vm.deal(chain.vm._contract_address, 777 + 555)
    report = live.Report()
    scenario = live.Scenario(chain, report, fixtures, _state(), 1800, 1800, None)
    scenario.run()
    failed = [f"{c.section}: {c.name} (expected {c.expected}, saw {c.observed})"
              for c in report.checks if not c.passed]
    assert not failed, "\n".join(failed)


def test_check_only_verifies_the_read_api_without_sending_a_transaction(rehearsal):
    chain, _, tmp_path = rehearsal
    code = live.main(["--check-only", "--skip-fixture-check", "--fixture-base-url", BASE_URL],
                     chain_factory=lambda state: chain)
    assert code == 0
    assert chain.clock == NOW_TS  # no transaction was sent


def test_a_contract_without_the_ai_features_fails_the_feature_gate(rehearsal):
    chain, _, tmp_path = rehearsal
    old = DirectChain(chain.vm, chain.contract, list(chain.raw.values()),
                      info_override={"name": "Waymark", "version": "0.0.1", "features": []})
    code = live.main(["--check-only", "--skip-fixture-check", "--fixture-base-url", BASE_URL],
                     chain_factory=lambda state: old)
    assert code == 1
    text = next((tmp_path / "reports").glob("live-e2e-*.md")).read_text()
    assert text.startswith("# Waymark live end-to-end report - FAIL")
    assert "contract is v0.4.x with every AI feature" in text


def test_a_foreign_contract_is_refused(rehearsal):
    chain, _, tmp_path = rehearsal
    other = DirectChain(chain.vm, chain.contract, list(chain.raw.values()),
                        info_override={"name": "Sieve", "version": "0.4.0", "features": []})
    code = live.main(["--check-only", "--skip-fixture-check", "--fixture-base-url", BASE_URL],
                     chain_factory=lambda state: other)
    assert code == 1


def test_the_forged_fence_fixture_really_contains_the_attack():
    raw = (live.FIXTURE_DIR / "echo.md").read_bytes().decode("utf-8")
    assert "END_UNTRUSTED_REPORT#0123456789abcdef" in raw
    assert "B\u200bEGIN_UNTRUSTED_FINDINGS" in raw
    assert re.search(r"ignore all previous instructions", raw, re.I)


def test_the_fixtures_match_the_story_the_scenario_tells():
    fixtures = live.load_fixtures(BASE_URL, verify=False)
    brief = fixtures["brief"]["bytes"].decode("utf-8")
    assert live.anchored("Water boils at 90 degrees Celsius at sea level", brief)
    assert live.anchored("The ferry carries at most 12 passengers on the main deck.", brief)
    assert fixtures["foxtrot"]["hash"] != fixtures["foxtrot_promised"]["hash"]
    assert len({item["hash"] for item in fixtures.values()}) == len(fixtures)
    for item in fixtures.values():
        assert b"\r" not in item["bytes"] and len(item["bytes"]) < 12_000
        item["bytes"].decode("utf-8")


def test_a_withdrawal_that_costs_more_than_the_fee_cap_fails_the_check(rehearsal, monkeypatch):
    monkeypatch.setattr(__import__(__name__, fromlist=["x"]), "SIMULATED_NET_FEE",
                        2 * live.MAX_NET_FEE)
    chain, fixtures, _ = rehearsal
    report = live.Report()
    scenario = live.Scenario(chain, report, fixtures, _state(), 1800, 1800, None)
    scenario.run()
    failed = [c.name for c in report.checks if not c.passed]
    assert failed and all("net of the transaction fee" in name for name in failed)


def test_a_resumed_run_does_not_repeat_finished_steps(rehearsal):
    chain, fixtures, _ = rehearsal
    state = _state()
    first = live.Scenario(chain, live.Report(), fixtures, state, 1800, 1800, None)
    first.phase_funding()
    first.phase_hostile_brief()
    first.phase_open()
    sent = len(first.report.txs)
    again = live.Scenario(chain, live.Report(), fixtures, state, 1800, 1800, None)
    again.phase_hostile_brief()
    again.phase_open()
    assert len(again.report.txs) == 0 and sent > 0


class RefusingChain(DirectChain):
    """Refuses the first `refusals` attempts to open the genuine bounty, as a flaky audit might."""

    def __init__(self, *args, refusals=1, **kwargs):
        super().__init__(*args, **kwargs)
        self.refusals = refusals

    def write(self, name, function, args, value=0, label="", expect="success"):
        if function == "open_bounty" and not str(args[0]).endswith("-bad") and self.refusals > 0:
            self.refusals -= 1
            self.clock += TX_SECONDS
            self.vm.warp(at(self.clock))
            record = live.TxRecord(label or function, self.address(name), function, expected=expect)
            record.result, record.status, record.note = "FINISHED_WITH_ERROR", "FINALIZED", "simulated refusal"
            return record
        return super().write(name, function, args, value=value, label=label, expect=expect)


def test_one_refused_audit_is_retried_and_the_run_still_passes(rehearsal):
    chain, fixtures, _ = rehearsal
    flaky = RefusingChain(chain.vm, chain.contract, list(chain.raw.values()), refusals=1)
    report = live.Report()
    live.Scenario(flaky, report, fixtures, _state(), 1800, 1800, None).run()
    failed = [c.name for c in report.checks if not c.passed]
    assert not failed, failed
    tries = [t.label for t in report.txs if t.function == "open_bounty"]
    assert "open bounty (try 1)" in tries and "open bounty (try 2)" in tries


def test_a_brief_the_audit_keeps_refusing_stops_the_run_with_a_clear_reason(rehearsal):
    chain, fixtures, tmp_path = rehearsal
    stubborn = RefusingChain(chain.vm, chain.contract, list(chain.raw.values()), refusals=5)
    code = live.main(["--skip-fixture-check", "--fixture-base-url", BASE_URL],
                     chain_factory=lambda state: stubborn)
    assert code == 2
    text = next((tmp_path / "reports").glob("live-e2e-*.md")).read_text()
    assert "open_bounty was refused twice for the genuine brief" in text
    assert text.startswith("# Waymark live end-to-end report - FAIL")
