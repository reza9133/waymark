"""The client helpers a hunter uses must agree with the contract."""

import json
import subprocess
import sys
from pathlib import Path

import pytest

from scripts import waymark_tools
from tests.direct.support import BOUNTY_ID, Hunt, addr, deploy, file_claim, open_bounty, reveal

ROOT = Path(__file__).resolve().parents[2]


def test_a_client_sealed_claim_reveals_against_the_contract(direct_vm, direct_deploy, actors):
    contract = deploy(direct_vm, direct_deploy)
    open_bounty(contract, direct_vm, actors[0])
    hunt = Hunt("alpha", actors[1], salt=waymark_tools.new_salt())
    assert waymark_tools.commitment(addr(actors[0]), BOUNTY_ID, addr(actors[1]),
                                  hunt.committed_hash, hunt.salt) == hunt.seal(actors[0])
    seq = file_claim(contract, direct_vm, actors[0], hunt)
    reveal(contract, direct_vm, actors[0], hunt, seq)
    assert contract.get_claim(addr(actors[0]), BOUNTY_ID, seq)["status"] == "revealed"


def test_salts_are_unique_and_accepted_by_the_contract_format():
    salts = {waymark_tools.new_salt() for _ in range(50)}
    assert len(salts) == 50 and all(len(s) == 40 for s in salts)


@pytest.mark.parametrize("args", [
    ("0x1234", "b", "0x" + "22" * 20, "0x" + "00" * 32, "s" * 20),
    ("0x" + "11" * 20, "bad id", "0x" + "22" * 20, "0x" + "00" * 32, "s" * 20),
    ("0x" + "11" * 20, "b", "0x22", "0x" + "00" * 32, "s" * 20),
    ("0x" + "11" * 20, "b", "0x" + "22" * 20, "0xABC", "s" * 20),
    ("0x" + "11" * 20, "b", "0x" + "22" * 20, "0x" + "00" * 32, "short"),
])
def test_the_client_rejects_malformed_inputs(args):
    with pytest.raises(ValueError):
        waymark_tools.commitment(*args)


def test_the_cli_hashes_and_seals(tmp_path):
    report = tmp_path / "report.md"
    report.write_bytes(b"hello report\n")
    out = subprocess.run([sys.executable, str(ROOT / "scripts/waymark_tools.py"), "hash", str(report)],
                         capture_output=True, text=True, check=True)
    assert out.stdout.strip() == waymark_tools.sha256_hex(b"hello report\n")
    sealed = subprocess.run(
        [sys.executable, str(ROOT / "scripts/waymark_tools.py"), "seal", "--sponsor", "0x" + "11" * 20,
         "--bounty", "b1", "--hunter", "0x" + "22" * 20, "--report", str(report), "--salt", "z" * 24],
        capture_output=True, text=True, check=True)
    data = json.loads(sealed.stdout)
    assert data["report_hash"] == waymark_tools.sha256_hex(b"hello report\n") and data["salt"] == "z" * 24
    assert data["commitment"] == waymark_tools.commitment(
        "0x" + "11" * 20, "b1", "0x" + "22" * 20, data["report_hash"], "z" * 24)


def test_the_cli_reports_bad_input_with_a_nonzero_exit(tmp_path):
    result = subprocess.run(
        [sys.executable, str(ROOT / "scripts/waymark_tools.py"), "seal", "--sponsor", "nope",
         "--bounty", "b1", "--hunter", "0x" + "22" * 20, "--report", str(tmp_path / "missing.md")],
        capture_output=True, text=True)
    assert result.returncode == 2 and "error" in result.stderr
