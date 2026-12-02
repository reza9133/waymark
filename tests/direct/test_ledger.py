"""The pull-payment ledger: deposits, withdrawals and per-account isolation."""

import pytest

from tests.direct.support import addr, credit, deploy, deposit


def test_deposit_credits_only_the_sender_and_accumulates(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    deposit(contract, direct_vm, actors[0], 5 * 10**15)
    deposit(contract, direct_vm, actors[0], 10**15)
    deposit(contract, direct_vm, actors[1], 7)
    assert credit(contract, actors[0]) == 6 * 10**15
    assert credit(contract, actors[1]) == 7
    assert credit(contract, actors[2]) == 0
    assert contract.get_accounting()["total_credits"] == 6 * 10**15 + 7


def test_zero_value_deposit_is_rejected(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    direct_vm.sender = actors[0]
    direct_vm.value = 0
    with direct_vm.expect_revert("Deposit must be positive"):
        contract.deposit_credit()


def test_withdraw_pays_everything_once(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    deposit(contract, direct_vm, actors[0], 10**16)
    direct_vm.sender = actors[0]
    contract.withdraw_credit()
    assert credit(contract, actors[0]) == 0
    assert contract.get_accounting()["total_credits"] == 0
    with direct_vm.expect_revert("No available credit"):
        contract.withdraw_credit()


def test_withdraw_without_credit_is_rejected(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    direct_vm.sender = actors[3]
    with direct_vm.expect_revert("No available credit"):
        contract.withdraw_credit()


def test_one_account_cannot_touch_another_accounts_credit(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    deposit(contract, direct_vm, actors[0], 10**16)
    direct_vm.sender = actors[1]
    with direct_vm.expect_revert("No available credit"):
        contract.withdraw_credit()
    assert credit(contract, actors[0]) == 10**16


@pytest.mark.parametrize("bad", ["", "0x1234", "not-an-address", "0x" + "0" * 40])
def test_credit_lookup_rejects_malformed_owner(direct_vm, direct_deploy, bad):
    contract = deploy(direct_vm, direct_deploy)
    with direct_vm.expect_revert():
        contract.get_available_credit(bad)


def test_accounting_starts_empty(direct_vm, direct_deploy):
    contract = deploy(direct_vm, direct_deploy)
    accounting = contract.get_accounting()
    assert accounting["total_credits"] == 0
    assert accounting["total_locked_budgets"] == 0
    assert accounting["total_locked_stakes"] == 0
    assert accounting["accounted_liabilities"] == 0
    assert contract.get_bounty_count() == 0
    assert addr(b"\x01" * 20) == "0x" + "01" * 20
