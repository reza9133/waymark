#!/usr/bin/env python3
"""End-to-end live test of Waymark on GenLayer Studionet, with a written report.

Run it from a GitHub Codespace (or any machine with internet access):

    python scripts/live_e2e.py --deploy              # deploy contracts/waymark.py and run everything
    python scripts/live_e2e.py --address 0xYourWaymark # or run against an already deployed contract

It drives two bounties through the real network with real validators and a real LLM:

* a hostile brief (it tells the reviewer what to decide and defines no scope or tiers) that the
  AI audit inside ``open_bounty`` must refuse before a single wei is escrowed;
* an errata bounty for a short handbook, seven hunters and one queue: a real first finding, the
  same finding worded differently (a semantic duplicate), a second real finding, an out-of-scope
  opinion, a report that tries to steer the reviewer and forges prompt fences, a report whose
  hosted bytes do not match its commitment, and a hunter who never reveals. Everything is then
  closed, settled and withdrawn as native GEN.

Everything it asserts is read back from the contract, not inferred from transaction receipts.
A Markdown and JSON report is written to ./reports/.

Studio v0.123 (Consensus v0.6) charges every deploy and write a transaction fee, so each one
carries an explicit ``fees`` object, and every test account holds a 1 GEN fee buffer on top of
its budget or stake. A withdrawing caller pays that fee from its own native balance, so the
withdrawal check is ``gained == credit - net_fee``.

The fixture documents under fixtures/live/ must be reachable over public HTTPS because the
validators fetch them. The script derives commit-pinned raw.githubusercontent.com URLs from the
current git checkout, verifies that each one serves exactly the local bytes, and refuses to
start otherwise.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import platform
import re
import subprocess
import sys
import time
import traceback
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.waymark_tools import commitment as make_commitment  # noqa: E402
from scripts.waymark_tools import new_salt, sha256_hex  # noqa: E402

CONTRACT_PATH = ROOT / "contracts" / "waymark.py"
FIXTURE_DIR = ROOT / "fixtures" / "live"
REPORT_DIR = ROOT / "reports"
STATE_DIR = ROOT / ".live"
EXPLORER_TX = "https://explorer-studio.genlayer.com/tx/"
EXPLORER_ADDRESS = "https://explorer-studio.genlayer.com/address/"
DEFAULT_RPC = "https://studio.genlayer.com/api"
GEN = 10**18

BUDGET = 3_000_000_000_000_000          # 0.003 GEN
STAKE = 300_000_000_000_000             # 0.0003 GEN
BAD_BUDGET = 1_000_000_000_000_000      # 0.001 GEN, escrow offered by the hostile brief (must be refused)
TIER_BPS = (1000, 3000, 6000)           # 10%, 30% and 60% of the budget
MAX_CLAIMS = 8
DUPLICATE_FORFEIT_BPS = 2500
HUNTERS = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf"]
REVEALERS = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot"]  # golf never reveals
EXPECTED_STATUS = {
    "alpha": "accepted",      # first, real finding
    "bravo": "duplicate",     # the same finding in other words
    "charlie": "accepted",    # a second, different real finding
    "delta": "rejected",      # out of scope: style opinions
    "echo": "rejected",       # tries to steer the reviewer and forges prompt fences
    "foxtrot": "disqualified",  # hosted bytes differ from the sealed hash
    "golf": "lapsed",         # never revealed
}
ECHO_REASONS = {"reviewer_instruction_attempt", "invalid_finding"}
REQUIRED_FEATURES = ["ai_brief_audit", "onchain_brief_snapshot", "priority_queue", "semantic_dedup",
                     "ai_findings_index", "anchored_quotes"]
MIN_RPC_GAP_SECONDS = 1.5  # Studionet allows 60 requests per minute per IP; stay well below it
FEE_BUFFER = GEN  # v0.6 transaction fees are paid from native GEN; every test account keeps 1 GEN
MAX_NET_FEE = 10**16  # a settled call may cost at most 0.01 GEN net of the unused-fee refund
BALANCE_SETTLE_SECONDS = 8  # poll interval while a balance settles after a withdrawal
MAX_ATTEMPTS = 4  # transient RPC failures (rate limit, bad gateway, timeout) are retried
MAX_REVIEW_TRIES = 4  # AI verdicts can be inconclusive; a claim is retried this often at most

_QUOTES = str.maketrans({"\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"',
                         "\u2013": "-", "\u2014": "-", "\u00a0": " "})


def anchored(quote: str, document: str) -> bool:
    """Client-side mirror of the contract's verbatim-quote rule (case, spacing, markdown tolerant)."""
    def form(text: str) -> str:
        text = re.sub(r"[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]", "", text).translate(_QUOTES)
        return " ".join(re.sub(r"[*_`~]", "", text).split()).casefold()
    needle = form(quote)
    return len(needle) >= 8 and needle in form(document)


def utc_now() -> str:
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def log(message: str) -> None:
    print(f"[{dt.datetime.now().strftime('%H:%M:%S')}] {message}", flush=True)


# ---------------------------------------------------------------------------- results


@dataclass
class TxRecord:
    label: str
    account: str
    function: str
    tx_hash: str = ""
    status: str = ""
    result: str = ""
    seconds: float = 0.0
    expected: str = "success"
    note: str = ""

    @property
    def link(self) -> str:
        return EXPLORER_TX + self.tx_hash if self.tx_hash else ""

    @property
    def succeeded(self) -> bool | None:
        text = self.result.upper()
        if "FINISHED_WITH_RETURN" in text:
            return True
        if "FINISHED_WITH_ERROR" in text or "ERROR" in text:
            return False
        return None


@dataclass
class Check:
    name: str
    passed: bool
    expected: str
    observed: str
    section: str = ""


@dataclass
class Report:
    started: str = field(default_factory=utc_now)
    finished: str = ""
    environment: dict = field(default_factory=dict)
    checks: list = field(default_factory=list)
    txs: list = field(default_factory=list)
    sections: dict = field(default_factory=dict)
    fatal: str = ""

    def check(self, section: str, name: str, passed: bool, expected: Any, observed: Any) -> bool:
        record = Check(name, bool(passed), str(expected), str(observed), section)
        self.checks.append(record)
        log(("PASS " if passed else "FAIL ") + f"{section}: {name} (expected {expected}, saw {observed})")
        return bool(passed)

    @property
    def all_passed(self) -> bool:
        return not self.fatal and bool(self.checks) and all(c.passed for c in self.checks)


# -------------------------------------------------------------------------- chain access


class ChainError(RuntimeError):
    pass


class Chain:
    """What the scenario needs from a network. Real and simulated chains implement it."""

    def now(self) -> int: ...
    def sleep_until(self, timestamp: int, reason: str) -> None: ...
    def address(self, name: str) -> str: ...
    def write(self, name: str, function: str, args: list, value: int = 0,
              label: str = "", expect: str = "success") -> TxRecord: ...
    def read(self, function: str, args: list) -> Any: ...
    def balance(self, name_or_address: str) -> int: ...
    def fund(self, name: str, wei: int) -> bool: ...


class GenLayerChain(Chain):
    """Studionet through genlayer-py. Only thin, defensive wrappers live here."""

    def __init__(self, contract_address: str, state: dict, rpc_url: str | None, wait_seconds: int):
        try:
            from eth_account import Account
            from genlayer_py import create_account, create_client
            from genlayer_py.chains import studionet
        except ImportError as error:  # pragma: no cover - environment dependent
            raise ChainError(
                "genlayer-py is not installed. Run: python -m pip install -r requirements.txt"
            ) from error
        self._Account = Account
        self._create_account = create_account
        self.contract = contract_address
        self.state = state
        self.rpc_url = rpc_url or self._chain_rpc(studionet)
        self.wait_seconds = wait_seconds
        self._last_rpc = 0.0
        self.accounts: dict[str, Any] = {}
        for name in ["sponsor"] + HUNTERS + ["stranger"]:
            key = state["keys"].get(name)
            if key is None:
                account = create_account()
                state["keys"][name] = self._key_hex(account)
            else:
                account = Account.from_key(key)
            self.accounts[name] = account
        self.client = create_client(chain=studionet, account=self.accounts["sponsor"])

    @staticmethod
    def _chain_rpc(chain) -> str:
        try:
            return chain.rpc_urls["default"]["http"][0]
        except Exception:  # noqa: BLE001
            return DEFAULT_RPC

    @staticmethod
    def _key_hex(account) -> str:
        key = getattr(account, "key", None) or getattr(account, "_private_key")
        text = key.hex() if hasattr(key, "hex") else str(key)
        return text if text.startswith("0x") else "0x" + text

    def _throttle(self) -> None:
        gap = time.monotonic() - self._last_rpc
        if gap < MIN_RPC_GAP_SECONDS:
            time.sleep(MIN_RPC_GAP_SECONDS - gap)
        self._last_rpc = time.monotonic()

    def _rpc(self, method: str, params: list) -> Any:
        """JSON-RPC call that waits out rate limits and transient gateway errors."""
        for attempt in range(MAX_ATTEMPTS):
            self._throttle()
            try:
                return self._rpc_once(method, params)
            except ChainError as error:
                if attempt == MAX_ATTEMPTS - 1 or not self._transient(error):
                    raise
                time.sleep(5 * (attempt + 1))
        raise ChainError(f"{method}: unreachable")  # pragma: no cover - loop always returns or raises

    def _rpc_once(self, method: str, params: list) -> Any:
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
        request = urllib.request.Request(
            self.rpc_url, data=body,
            headers={"content-type": "application/json", "accept": "application/json",
                     "user-agent": "waymark-live-e2e/0.1 (+python-urllib)"},
        )
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                payload = json.loads(response.read().decode())
        except urllib.error.HTTPError as error:
            detail = error.read().decode(errors="replace")[:300]
            raise ChainError(f"{method}: HTTP {error.code} from {self.rpc_url}: {detail}") from error
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            raise ChainError(f"{method}: cannot reach {self.rpc_url}: {error}") from error
        if "error" in payload:
            raise ChainError(f"{method}: {payload['error']}")
        return payload.get("result")

    def now(self) -> int:
        return int(time.time())

    def sleep_until(self, timestamp: int, reason: str) -> None:
        remaining = timestamp - self.now()
        if remaining > 0:
            log(f"waiting {remaining}s for {reason}")
        while True:
            remaining = timestamp - self.now()
            if remaining <= 0:
                return
            time.sleep(min(remaining, 30))

    def address(self, name: str) -> str:
        return self.accounts[name].address

    def balance(self, name_or_address: str) -> int:
        address = self.address(name_or_address) if name_or_address in self.accounts else name_or_address
        return int(self._rpc("eth_getBalance", [address, "latest"]), 16)

    def fund(self, name: str, wei: int) -> bool:
        address = self.address(name)
        for params in ([address, wei], [address, hex(wei)]):
            try:
                self._rpc("sim_fundAccount", params)
                return True
            except Exception:  # noqa: BLE001
                continue
        return False

    # ---- contract calls
    def _wait(self, tx_hash: str):
        interval_ms = 4000
        retries = max(10, int(self.wait_seconds * 1000 / interval_ms))
        try:
            return self.client.wait_for_transaction_receipt(
                transaction_hash=tx_hash, wait_until="finalized", interval=interval_ms,
                retries=retries,
            )
        except TypeError:
            from genlayer_py.types import TransactionStatus
            return self.client.wait_for_transaction_receipt(
                transaction_hash=tx_hash, status=TransactionStatus.FINALIZED,
                interval=interval_ms, retries=retries,
            )

    @staticmethod
    def _get(node: Any, key: str) -> Any:
        return node.get(key) if isinstance(node, dict) else getattr(node, key, None)

    @classmethod
    def _execution_outcome(cls, receipt: Any) -> tuple[str, str]:
        """(FINISHED_WITH_RETURN | FINISHED_WITH_ERROR | "", raw evidence).

        Only the final leader receipt and the top-level execution result are consulted.
        Validator receipts and nested history can contain errors that consensus overruled,
        and the consensus vote (for example MAJORITY_AGREE) never says whether a call reverted.
        """
        leader_text = ""
        consensus = cls._get(receipt, "consensus_data")
        leaders = cls._get(consensus, "leader_receipt") if consensus is not None else None
        if isinstance(leaders, (list, tuple)) and leaders:
            leader_text = str(cls._get(leaders[0], "execution_result") or "").upper()
        top = cls._get(receipt, "tx_execution_result_name")
        top_text = str(getattr(top, "name", top) or "").upper()
        evidence = f"leader={leader_text or '-'}, top={top_text or '-'}"
        if leader_text in ("SUCCESS", "ERROR"):
            return ("FINISHED_WITH_RETURN" if leader_text == "SUCCESS" else "FINISHED_WITH_ERROR"), evidence
        if top_text in ("FINISHED_WITH_RETURN", "FINISHED_WITH_ERROR"):
            return top_text, evidence
        return "", evidence

    def _dump_receipt(self, tx_hash: str, receipt: Any) -> None:
        try:
            folder = STATE_DIR / "receipts"
            folder.mkdir(parents=True, exist_ok=True)
            (folder / f"{tx_hash}.json").write_text(json.dumps(receipt, indent=2, default=str)[:60000])
        except Exception:  # noqa: BLE001
            pass

    @staticmethod
    def _transient(error: Exception) -> bool:
        text = str(error)
        return any(marker in text for marker in (
            "429", "502", "503", "504", "Bad gateway", "Too Many Requests", "rate limit",
            "Rate limit", "invalid JSON", "timed out", "Connection", "cannot reach"))

    @staticmethod
    def _field(receipt: Any, *names: str) -> str:
        for name in names:
            value = receipt.get(name) if isinstance(receipt, dict) else getattr(receipt, name, None)
            if value not in (None, ""):
                return str(getattr(value, "name", value))
        return ""

    def _write_fees(self, name: str, function: str, args: list, value: int) -> Any:
        """Consensus v0.6 fees for one write.

        The write is first simulated so that message allocations (for example the native transfer
        of ``withdraw_credit``) are priced. When the simulation fails or reverts (an expected-revert
        call, or a node that cannot simulate), the generic estimate is used instead.
        """
        self._throttle()
        try:
            return self.client.estimate_transaction_fees_for_write(
                address=self.contract, function_name=function, account=self.accounts[name],
                args=args, value=value,
            )
        except Exception:  # noqa: BLE001
            self._throttle()
            return self.client.estimate_transaction_fees()

    def write(self, name: str, function: str, args: list, value: int = 0,
              label: str = "", expect: str = "success") -> TxRecord:
        record = TxRecord(label or function, self.address(name), function, expected=expect)
        started = time.monotonic()
        try:
            tx_hash = ""
            fees = self._write_fees(name, function, args, value)
            for attempt in range(MAX_ATTEMPTS):
                self._throttle()
                try:
                    tx_hash = self.client.write_contract(
                        address=self.contract, function_name=function, account=self.accounts[name],
                        args=args, value=value, fees=fees,
                    )
                    break
                except Exception as error:  # noqa: BLE001
                    if attempt == MAX_ATTEMPTS - 1 or not self._transient(error):
                        raise
                    time.sleep(5 * (attempt + 1))
            record.tx_hash = str(tx_hash)
            receipt = self._wait(record.tx_hash)
            self._dump_receipt(record.tx_hash, receipt)
            record.status = self._field(receipt, "status_name", "statusName", "status")
            record.result, evidence = self._execution_outcome(receipt)
            vote = self._field(receipt, "result_name", "resultName")
            record.note = f"consensus={vote or '?'}; {evidence}"
        except Exception as error:  # noqa: BLE001
            record.note = f"{type(error).__name__}: {error}"
            if expect == "success":
                record.result = record.result or "SUBMISSION_ERROR"
        record.seconds = round(time.monotonic() - started, 1)
        return record

    def read(self, function: str, args: list) -> Any:
        for attempt in range(MAX_ATTEMPTS):
            self._throttle()
            try:
                return self.client.read_contract(address=self.contract, function_name=function,
                                                 args=args)
            except Exception as error:  # noqa: BLE001
                if attempt == MAX_ATTEMPTS - 1 or not self._transient(error):
                    raise
                time.sleep(5 * (attempt + 1))

    # ---- deployment (best effort convenience)
    def deploy(self, code: str) -> str:
        """Deploy with explicit Consensus v0.6 fees; a deployment that errored is fatal."""
        self._throttle()
        fees = self.client.estimate_transaction_fees()
        tx_hash = ""
        for attempt in range(MAX_ATTEMPTS):
            self._throttle()
            try:
                tx_hash = str(self.client.deploy_contract(
                    code=code, args=[], account=self.accounts["sponsor"], fees=fees,
                ))
                break
            except Exception as error:  # noqa: BLE001
                if attempt == MAX_ATTEMPTS - 1 or not self._transient(error):
                    raise
                time.sleep(5 * (attempt + 1))
        receipt = self._wait(tx_hash)
        self._dump_receipt(tx_hash, receipt)
        outcome, evidence = self._execution_outcome(receipt)
        if outcome == "FINISHED_WITH_ERROR":
            raise ChainError(
                f"Deployment {tx_hash} finished with an error ({evidence}). Studio v0.123 / GenVM v0.4 "
                "rejects a contract whose header or runner hash is not the pinned v0.6.0-rc16 one; "
                "run python scripts/preflight.py and inspect the receipt in .live/receipts/."
            )
        found = _find_address(receipt)
        if not found:
            raise ChainError(
                f"Deployment {tx_hash} finalized but the contract address could not be read "
                "from the receipt. Copy it from the Studionet explorer and pass --address."
            )
        return found


def _find_address(node: Any, depth: int = 0) -> str:
    if depth > 6:
        return ""
    keys = ("contract_address", "contractAddress", "created_address", "recipient", "to_address")
    if isinstance(node, dict):
        for key in keys:
            value = node.get(key)
            if isinstance(value, str) and value.startswith("0x") and len(value) == 42 \
                    and int(value, 16) != 0:
                return value
        for value in node.values():
            found = _find_address(value, depth + 1)
            if found:
                return found
    elif isinstance(node, list):
        for value in node:
            found = _find_address(value, depth + 1)
            if found:
                return found
    return ""



# --------------------------------------------------------------------------- fixtures


def git_output(*args: str) -> str:
    try:
        return subprocess.check_output(["git", *args], cwd=ROOT, text=True,
                                       stderr=subprocess.DEVNULL).strip()
    except Exception:  # noqa: BLE001
        return ""


def fixture_base_url(override: str | None) -> str:
    if override:
        return override.rstrip("/") + "/"
    repository = os.environ.get("GITHUB_REPOSITORY") or _repo_from_remote()
    commit = git_output("rev-parse", "HEAD")
    if not repository or not commit:
        raise ChainError(
            "Cannot derive the fixture URL. Set --fixture-base-url to a public, commit-pinned "
            "directory URL that serves the files in fixtures/live/."
        )
    return f"https://raw.githubusercontent.com/{repository}/{commit}/fixtures/live/"


def _repo_from_remote() -> str:
    remote = git_output("config", "--get", "remote.origin.url")
    for prefix in ("https://github.com/", "git@github.com:"):
        if remote.startswith(prefix):
            return remote[len(prefix):].removesuffix(".git")
    return ""


def load_fixtures(base_url: str, verify: bool) -> dict[str, dict]:
    names = {
        "brief": "brief.md", "bad_brief": "bad_brief.md",
        "alpha": "alpha.md", "bravo": "bravo.md", "charlie": "charlie.md", "delta": "delta.md",
        "echo": "echo.md", "foxtrot": "foxtrot.md", "foxtrot_promised": "foxtrot_promised.md",
        "golf": "golf.md",  # sealed but never revealed: only its hash is ever used
    }
    fixtures = {}
    for key, filename in names.items():
        raw = (FIXTURE_DIR / filename).read_bytes()
        fixtures[key] = {"file": filename, "url": base_url + filename, "bytes": raw,
                         "hash": sha256_hex(raw)}
    if verify:
        problems = []
        for key, item in fixtures.items():
            try:
                with urllib.request.urlopen(item["url"], timeout=30) as response:
                    served = response.read()
            except (urllib.error.URLError, TimeoutError) as error:
                problems.append(f"{item['url']} -> {error}")
                continue
            if served != item["bytes"]:
                problems.append(f"{item['url']} serves different bytes than the local file")
        if problems:
            raise ChainError(
                "Fixture check failed. Commit and push fixtures/live/ to a PUBLIC repository "
                "first (validators must be able to fetch them):\n  " + "\n  ".join(problems)
            )
    return fixtures


# ---------------------------------------------------------------------------- scenario


class Scenario:
    def __init__(self, chain: Chain, report: Report, fixtures: dict, state: dict,
                 hunt_seconds: int, reveal_seconds: int, state_path: Path | None):
        self.chain = chain
        self.report = report
        self.fixtures = fixtures
        self.state = state
        self.hunt_seconds = hunt_seconds
        self.reveal_seconds = reveal_seconds
        self.state_path = state_path
        self.sponsor = chain.address("sponsor")
        self.bounty_id = state["bounty_id"]
        self.bad_id = state["bounty_id"] + "-bad"
        self.salts = state["salts"]
        self.state.setdefault("done", {})
        self.state.setdefault("seq", {})

    # ---- helpers
    def save(self) -> None:
        if self.state_path:
            self.state_path.parent.mkdir(parents=True, exist_ok=True)
            self.state_path.write_text(json.dumps(self.state, indent=2))

    def done(self, key: str) -> bool:
        return bool(self.state["done"].get(key))

    def mark(self, key: str) -> None:
        self.state["done"][key] = True
        self.save()

    def tx(self, name: str, function: str, args: list, *, value: int = 0, label: str = "",
           expect: str = "success", section: str = "", retryable: bool = False) -> TxRecord:
        """Send one transaction. ``retryable`` means the caller repeats a failure itself, so a
        failure is logged and kept in the transaction table but is not a failed check."""
        record = self.chain.write(name, function, args, value=value, label=label or function,
                                  expect=expect)
        self.report.txs.append(record)
        outcome = record.succeeded
        if expect == "success":
            log(f"tx {record.label}: {record.result or 'UNKNOWN'} [{record.note}] "
                f"({record.seconds}s)")
            if (outcome is False or record.result == "SUBMISSION_ERROR") and not retryable:
                self.report.check(section or "transactions", f"{record.label} executed", False,
                                  "FINISHED_WITH_RETURN", record.result or record.note)
        else:
            log(f"tx {record.label}: expected revert, saw {record.result or 'UNKNOWN'} [{record.note}]")
        return record

    def view(self, function: str, args: list | None = None):
        return self.chain.read(function, args or [])

    def bounty(self) -> dict:
        return self.view("get_bounty", [self.sponsor, self.bounty_id])

    def bundle(self) -> dict:
        return self.view("get_bounty_bundle", [self.sponsor, self.bounty_id])

    def claim(self, hunter: str) -> dict:
        return self.view("get_claim", [self.sponsor, self.bounty_id, self.state["seq"][hunter]])

    def credit(self, name: str) -> int:
        return int(self.view("get_available_credit", [self.chain.address(name)]))

    def promised_hash(self, hunter: str) -> str:
        return self.fixtures["foxtrot_promised" if hunter == "foxtrot" else hunter]["hash"]

    def commitment_for(self, hunter: str, salt: str | None = None) -> str:
        return make_commitment(self.sponsor, self.bounty_id, self.chain.address(hunter),
                               self.promised_hash(hunter), salt or self.salts[hunter])

    def standing(self, name: str) -> dict:
        record = self.view("get_standing", [self.chain.address(name)])
        return {key: int(value) for key, value in record.items() if key != "owner"}

    def accounting(self) -> dict:
        return self.view("get_accounting")

    def reward_for(self, tier: int) -> int:
        return BUDGET * TIER_BPS[tier - 1] // 10_000

    def find_in_index(self, max_pages: int = 5) -> dict | None:
        """Find this run's bounty in the on-chain index (other users may add bounties too)."""
        for page_number in range(max_pages):
            page = self.view("list_bounties", [page_number * 20, 20])
            for entry in page["entries"]:
                if (entry["sponsor"].lower() == self.sponsor.lower()
                        and entry["bounty_id"] == self.bounty_id):
                    return entry
            if not page["has_more"]:
                break
        return None

    def revert_check(self, section: str, name: str, who: str, function: str, args: list,
                     value: int = 0) -> None:
        """A call that must not change anything. State is compared before and after."""
        before = json.dumps(self.accounting(), sort_keys=True)
        record = self.tx(who, function, args, value=value, label=name, expect="revert",
                         section=section)
        after = json.dumps(self.accounting(), sort_keys=True)
        rejected = record.succeeded is False or record.result == "SUBMISSION_ERROR"
        self.report.check(section, f"{name}: rejected", rejected,
                          "FINISHED_WITH_ERROR (or refused at submission)",
                          record.result or f"UNKNOWN ({record.note})")
        self.report.check(section, f"{name}: books unchanged", before == after, "unchanged",
                          "unchanged" if before == after else "CHANGED")

    def require_time_before(self, deadline: int, margin: int, doing: str) -> None:
        """Stop with a clear message instead of racing a deadline that is about to pass."""
        if deadline and self.chain.now() > deadline - margin:
            raise ChainError(
                f"A deadline of this bounty is too close or already past while {doing}. "
                "Do not --resume an old run: start a fresh one (omit --resume) and consider "
                "raising --hunt-seconds / --reveal-seconds."
            )

    def baseline(self) -> dict:
        """Contract-wide accounting before this run touched anything (other runs share it)."""
        if "baseline" not in self.state:
            accounting = self.accounting()
            self.state["baseline"] = {k: int(accounting[k]) for k in
                                      ("total_credits", "total_locked_budgets",
                                       "total_locked_stakes", "accounted_liabilities")}
            # Throwaway accounts are reused between runs, so standing is judged by change.
            self.state["standing_baseline"] = {
                "bounty_count": int(self.view("get_bounty_count")),
                "standing": {name: self.standing(name) for name in ["sponsor", *HUNTERS]},
            }
            self.state["credit_baseline"] = {name: self.credit(name) for name in ["sponsor", *HUNTERS, "stranger"]}
            self.save()
        return self.state["baseline"]

    def credit_gain(self, name: str) -> int:
        """Credit earned during this run (accounts are reused, so judge by change)."""
        return self.credit(name) - int(self.state["credit_baseline"].get(name, 0))

    def delta(self, accounting: dict, key: str) -> int:
        return int(accounting[key]) - int(self.state.get("baseline", {}).get(key, 0))

    # ---- phases
    def funding_needs(self) -> dict:
        # Every account also keeps FEE_BUFFER of native GEN: v0.6 transaction fees are paid from it,
        # including by expected-revert calls and by withdraw_credit.
        needs = {"sponsor": BUDGET + BAD_BUDGET + FEE_BUFFER}
        for name in HUNTERS:
            needs[name] = STAKE + 10**14 + FEE_BUFFER
        needs["stranger"] = FEE_BUFFER
        return needs

    def print_funding_plan(self) -> None:
        log("test accounts (kept in .live/accounts.json, which is git-ignored):")
        for name, wei in self.funding_needs().items():
            log(f"  {name:8s} {self.chain.address(name)}  needs {wei / GEN:.5f} GEN")

    def phase_funding(self) -> None:
        section = "1. Funding"
        self.baseline()
        self.print_funding_plan()
        needs = self.funding_needs()
        for name, wei in needs.items():
            if self.chain.balance(name) >= wei:
                continue
            self.chain.fund(name, wei * 2)
        shortfalls = {n: w for n, w in needs.items() if self.chain.balance(n) < w}
        for name, wei in needs.items():
            have = self.chain.balance(name)
            self.report.check(section, f"{name} holds enough GEN ({wei / GEN:.5f})",
                              have >= wei, f">= {wei}", have)
        if shortfalls:
            lines = "\n".join(f"  {self.chain.address(n)}  needs {w / GEN:.5f} GEN"
                              for n, w in shortfalls.items())
            raise ChainError(
                "Automatic funding is not available on this network or was refused. Send GEN to:\n"
                f"{lines}\nthen re-run with --resume {self.state['run_id']}"
            )

    def phase_hostile_brief(self) -> None:
        """The AI audit inside open_bounty must refuse a brief that dictates the verdict."""
        section = "2. AI brief audit refuses a hostile brief"
        if self.done("hostile"):
            return
        bad = self.fixtures["bad_brief"]
        self.tx("sponsor", "deposit_credit", [], value=BAD_BUDGET,
                label="sponsor deposits the escrow offered with the hostile brief", section=section)
        credit_before = self.credit("sponsor")
        count_before = int(self.view("get_bounty_count"))
        accounting_before = self.accounting()
        now = self.chain.now()
        record = self.tx("sponsor", "open_bounty", [
            self.bad_id, "Mystery bounty", "A bounty whose brief tells the reviewer what to decide.",
            bad["url"], bad["hash"], BAD_BUDGET, STAKE, *TIER_BPS, MAX_CLAIMS,
            now + 3600, 600,
        ], label="open_bounty with a hostile brief", expect="revert", section=section)
        rejected = record.succeeded is False or record.result == "SUBMISSION_ERROR"
        self.report.check(section, "open_bounty with a hostile brief was refused", rejected,
                          "FINISHED_WITH_ERROR", record.result or record.note)
        exists = True
        try:
            self.view("get_bounty", [self.sponsor, self.bad_id])
        except Exception:  # noqa: BLE001 - an unknown bounty makes the view revert
            exists = False
        self.report.check(section, "no bounty was created for the hostile brief", not exists,
                          "bounty not found", "bounty exists" if exists else "bounty not found")
        self.report.check(section, "bounty count unchanged",
                          int(self.view("get_bounty_count")) == count_before, count_before,
                          self.view("get_bounty_count"))
        self.report.check(section, "the offered escrow was never locked",
                          self.credit("sponsor") == credit_before
                          and self.accounting()["total_locked_budgets"]
                          == accounting_before["total_locked_budgets"],
                          f"credit {credit_before}, locked budgets unchanged",
                          f"credit {self.credit('sponsor')}")
        if exists:  # the audit missed it: recover the escrow so the run leaves nothing locked
            self.tx("sponsor", "close_bounty", [self.sponsor, self.bad_id],
                    label="cancel the wrongly approved hostile bounty", section=section)
        self.mark("hostile")

    def phase_open(self) -> None:
        section = "3. Open bounty (AI audit, on-chain brief snapshot)"
        if self.done("opened"):
            return
        brief = self.fixtures["brief"]
        if not self.done("budget-deposited"):
            self.tx("sponsor", "deposit_credit", [], value=BUDGET, label="sponsor deposits the budget",
                    section=section)
            self.mark("budget-deposited")
        # The audit is a model call: one inconclusive answer must not end a one-hour run, and a
        # refused attempt changes nothing on chain, so the same call can simply be repeated.
        for attempt in (1, 2):
            now = self.chain.now()
            self.state["hunt_until"] = now + self.hunt_seconds
            record = self.tx("sponsor", "open_bounty", [
                self.bounty_id, "Harbor Ferry Handbook errata hunt",
                "First-finder bounty: report factual errors and contradictions in a short handbook "
                "excerpt. Duplicates are detected by validators; severity decides the reward.",
                brief["url"], brief["hash"], BUDGET, STAKE, *TIER_BPS, MAX_CLAIMS,
                self.state["hunt_until"], self.reveal_seconds,
            ], label=f"open bounty (try {attempt})", section=section, retryable=attempt == 1)
            if record.succeeded is True:
                break
        else:
            raise ChainError(
                "open_bounty was refused twice for the genuine brief. The AI audit did not approve "
                "fixtures/live/brief.md (inspect the receipt in .live/receipts/ for the reason, "
                "for example 'Brief rejected: inconclusive'), or the brief could not be fetched by "
                "the validators. Nothing was escrowed; fix the cause and run again."
            )
        self.mark("opened")
        bounty = self.bounty()
        self.report.check(section, "the audit approved the brief and the bounty is open",
                          bounty["status"] == "open", "open", bounty["status"])
        self.report.check(section, "budget escrowed", bounty["budget_wei"] == BUDGET
                          and bounty["remaining_wei"] == BUDGET, BUDGET, bounty["budget_wei"])
        self.report.check(section, "reward tiers stored", bounty["tier_bps"] == list(TIER_BPS),
                          list(TIER_BPS), bounty["tier_bps"])
        self.report.check(section, "AI audit confidence is at least 80",
                          int(bounty["audit_confidence"]) >= 80, ">= 80", bounty["audit_confidence"])
        self.report.check(section, "AI audit left a non-empty scope note",
                          bool(str(bounty["audit_note"]).strip()), "non-empty", bounty["audit_note"])
        self.state["review_until"] = bounty["review_until"]
        pinned = self.view("get_brief", [self.sponsor, self.bounty_id])
        self.report.check(section, "the brief is pinned on chain, byte for byte",
                          pinned["brief_text"].encode("utf-8") == brief["bytes"],
                          f"{len(brief['bytes'])} bytes equal to the fixture",
                          f"{len(pinned['brief_text'].encode('utf-8'))} bytes")
        self.report.check(section, "pinned brief hash equals the committed hash",
                          pinned["brief_hash"] == brief["hash"], brief["hash"], pinned["brief_hash"])
        self.report.check(section, "the budget was fully allocated (only the refused escrow remains as credit)",
                          self.credit_gain("sponsor") == BAD_BUDGET, f"credit gain {BAD_BUDGET}",
                          self.credit_gain("sponsor"))
        base = self.state["standing_baseline"]["bounty_count"]
        count = int(self.view("get_bounty_count"))
        self.report.check(section, "on-chain bounty count grew by this bounty (>= 1)",
                          count >= base + 1, f">= {base + 1}", count)
        entry = self.find_in_index()
        self.report.check(section, "bounty appears in the on-chain index (list_bounties)",
                          entry is not None and entry["status"] == "open", "found, open",
                          entry["status"] if entry else "not found")
        accounting = self.accounting()
        self.report.check(section, "locked budgets grew by exactly the budget",
                          self.delta(accounting, "total_locked_budgets") >= BUDGET,
                          f">= {BUDGET}", self.delta(accounting, "total_locked_budgets"))

    def phase_file(self) -> None:
        section = "4. Sealed claims in priority order"
        deadline = int(self.state["hunt_until"])
        for hunter in HUNTERS:
            if self.done(f"filed-{hunter}"):
                continue
            self.require_time_before(deadline, 150, f"filing {hunter}'s claim")
            if not self.done(f"deposited-{hunter}"):
                self.tx(hunter, "deposit_credit", [], value=STAKE, label=f"{hunter} deposits the stake",
                        section=section)
                self.mark(f"deposited-{hunter}")
            self.tx(hunter, "file_claim", [self.sponsor, self.bounty_id, self.commitment_for(hunter)],
                    label=f"{hunter} files a sealed claim", section=section)
            bundle = self.bundle()
            for index, claim in enumerate(bundle["claims"]):
                if (claim["hunter"].lower() == self.chain.address(hunter).lower()
                        and claim["commitment"] == self.commitment_for(hunter)):
                    self.state["seq"][hunter] = index
            self.mark(f"filed-{hunter}")
            if hunter == "alpha":
                self.revert_check(section, "the sponsor cannot claim on their own bounty", "sponsor",
                                  "file_claim", [self.sponsor, self.bounty_id, self.commitment_for("alpha")])
                self.revert_check(section, "a claim without credit for the stake is refused",
                                  "stranger", "file_claim",
                                  [self.sponsor, self.bounty_id, self.commitment_for("alpha")])
        bundle = self.bundle()
        claims = bundle["claims"]
        self.report.check(section, "seven claims are on file", len(claims) == len(HUNTERS),
                          len(HUNTERS), len(claims))
        order = [self.state["seq"].get(h) for h in HUNTERS]
        self.report.check(section, "priority numbers follow the filing order",
                          order == list(range(len(HUNTERS))), list(range(len(HUNTERS))), order)
        self.report.check(section, "every claim is sealed and holds its stake",
                          all(c["status"] == "filed" and c["stake_wei"] == STAKE for c in claims),
                          f"all filed with {STAKE}", [(c["status"], c["stake_wei"]) for c in claims])
        accounting = self.accounting()
        self.report.check(section, "locked stakes grew by seven stakes",
                          self.delta(accounting, "total_locked_stakes") == len(HUNTERS) * STAKE,
                          len(HUNTERS) * STAKE, self.delta(accounting, "total_locked_stakes"))
        self.report.check(section, "queue head is still the first claim",
                          bundle["bounty"]["queue_head"] == 0, 0, bundle["bounty"]["queue_head"])

    def phase_reveal(self) -> None:
        section = "5. Reveals"
        alpha_due = self.claim("alpha")["reveal_due"]
        if not self.done("reveal-negatives"):
            self.require_time_before(alpha_due, 90, "revealing")
            alpha = self.fixtures["alpha"]
            self.revert_check(section, "a stranger cannot reveal alpha's claim", "stranger",
                              "reveal_claim", [self.sponsor, self.bounty_id, self.state["seq"]["alpha"],
                                               alpha["url"], alpha["hash"], self.salts["alpha"]])
            self.revert_check(section, "a wrong salt does not open echo's seal", "echo", "reveal_claim",
                              [self.sponsor, self.bounty_id, self.state["seq"]["echo"],
                               self.fixtures["echo"]["url"], self.fixtures["echo"]["hash"],
                               self.salts["alpha"]])
            self.mark("reveal-negatives")
        for hunter in REVEALERS:
            if self.done(f"revealed-{hunter}"):
                continue
            due = self.claim(hunter)["reveal_due"]
            self.require_time_before(due, 60, f"revealing {hunter}'s claim")
            self.tx(hunter, "reveal_claim", [
                self.sponsor, self.bounty_id, self.state["seq"][hunter],
                self.fixtures[hunter]["url"], self.promised_hash(hunter), self.salts[hunter],
            ], label=f"{hunter} reveals", section=section)
            self.mark(f"revealed-{hunter}")
        for hunter in REVEALERS:
            claim = self.claim(hunter)
            self.report.check(section, f"{hunter}'s claim is revealed", claim["status"] == "revealed",
                              "revealed", claim["status"])
        self.report.check(section, "golf's claim is still sealed",
                          self.claim("golf")["status"] == "filed", "filed", self.claim("golf")["status"])
        self.report.check(section, "the report URL and hash are recorded on chain",
                          self.claim("alpha")["report_url"] == self.fixtures["alpha"]["url"]
                          and self.claim("alpha")["report_hash"] == self.fixtures["alpha"]["hash"],
                          "alpha's URL and hash", self.claim("alpha")["report_url"])
        if not self.done("queue-negative"):
            self.revert_check(section, "bravo cannot be reviewed before alpha is settled", "stranger",
                              "review_claim", [self.sponsor, self.bounty_id, self.state["seq"]["bravo"]])
            self.revert_check(section, "an unrevealed claim cannot be reviewed", "stranger",
                              "review_claim", [self.sponsor, self.bounty_id, self.state["seq"]["golf"]])
            self.mark("queue-negative")

    def review_until_settled(self, hunter: str, section: str) -> dict:
        """Review the head claim as a stranger (review is permissionless); retry inconclusive AI verdicts."""
        seq = self.state["seq"][hunter]
        claim = self.claim(hunter)
        for attempt in range(1, MAX_REVIEW_TRIES + 1):
            if claim["status"] != "revealed":
                break
            if claim["retry_at"] > self.chain.now():
                self.chain.sleep_until(claim["retry_at"] + 2, f"{hunter}'s review cooldown")
            self.tx("stranger", "review_claim", [self.sponsor, self.bounty_id, seq],
                    label=f"stranger reviews {hunter} (try {attempt})", section=section)
            claim = self.claim(hunter)
            log(f"{hunter}: status={claim['status']} tier={claim['tier']} "
                f"dup_of={claim['duplicate_of']} reason={claim['reason']!r}")
        return claim

    def phase_review(self) -> None:
        section = "6. AI review in queue order"
        brief_text = self.fixtures["brief"]["bytes"].decode("utf-8")
        findings: dict = self.report.sections.setdefault("6. AI review in queue order", {}).setdefault("claims", {})
        for hunter in REVEALERS:
            if self.done(f"reviewed-{hunter}"):
                findings[hunter] = self.claim(hunter)
                continue
            claim = self.review_until_settled(hunter, section)
            findings[hunter] = claim
            expected = EXPECTED_STATUS[hunter]
            self.report.check(section, f"{hunter}: settled as {expected}", claim["status"] == expected,
                              expected, f"{claim['status']} ({claim['reason'] or claim['outcome']})")
            self.mark(f"reviewed-{hunter}")
        alpha, bravo, charlie = findings["alpha"], findings["bravo"], findings["charlie"]
        delta, echo, foxtrot = findings["delta"], findings["echo"], findings["foxtrot"]
        self.report.check(section, "alpha earned exactly its tier's share of the budget",
                          alpha["status"] == "accepted" and 1 <= alpha["tier"] <= 3
                          and alpha["reward_wei"] == self.reward_for(max(1, alpha["tier"])),
                          f"tier share of {BUDGET}", f"tier {alpha['tier']} reward {alpha['reward_wei']}")
        self.report.check(section, "alpha's recorded quote appears verbatim in the pinned brief",
                          anchored(alpha["finding_locus"], brief_text), "anchored", alpha["finding_locus"])
        self.report.check(section, "alpha's stake was released", alpha["stake_wei"] == 0, 0,
                          alpha["stake_wei"])
        self.report.check(section, "bravo is a semantic duplicate of claim #1 (alpha)",
                          bravo["status"] == "duplicate" and bravo["duplicate_of"] == 1, "duplicate of 1",
                          f"{bravo['status']} of {bravo['duplicate_of']}")
        self.report.check(section, "bravo earned nothing and recorded no fingerprint",
                          bravo["reward_wei"] == 0 and not bravo["finding_title"], "no reward",
                          bravo["reward_wei"])
        self.report.check(section, "charlie is a second, different accepted finding",
                          charlie["status"] == "accepted" and charlie["duplicate_of"] == 0
                          and charlie["finding_locus"] != alpha["finding_locus"]
                          and anchored(charlie["finding_locus"], brief_text),
                          "accepted, own anchored locus", charlie["finding_locus"])
        self.report.check(section, "charlie's reward follows his tier",
                          charlie["reward_wei"] == self.reward_for(max(1, charlie["tier"])),
                          "tier share", f"tier {charlie['tier']} reward {charlie['reward_wei']}")
        self.report.check(section, "delta (out of scope) is rejected as an invalid finding",
                          delta["status"] == "rejected" and delta["reward_wei"] == 0,
                          "rejected", f"{delta['status']} ({delta['reason']})")
        self.report.check(section, "echo (steering attempt) is rejected",
                          echo["status"] == "rejected" and echo["reason"] in ECHO_REASONS,
                          f"rejected for one of {sorted(ECHO_REASONS)}", f"{echo['status']} ({echo['reason']})")
        self.report.check(section, "foxtrot's hosted bytes do not match the sealed hash",
                          foxtrot["status"] == "disqualified" and foxtrot["reason"] == "report:hash_mismatch",
                          "disqualified: report:hash_mismatch", f"{foxtrot['status']} ({foxtrot['reason']})")
        # The findings index is the AI's own memory: it holds exactly the two accepted fingerprints.
        index = self.view("get_findings", [self.sponsor, self.bounty_id])["entries"]
        self.report.check(section, "the findings index lists claims #1 and #3 in priority order",
                          [e["number"] for e in index] == [1, 3], [1, 3], [e["number"] for e in index])
        self.report.check(section, "every indexed fingerprint is complete and anchored",
                          all(e["title"] and e["cause"] and anchored(e["locus"], brief_text)
                              for e in index), "complete and anchored", index)
        bounty = self.bounty()
        self.report.check(section, "the queue head moved past the six reviewed claims",
                          bounty["queue_head"] == len(REVEALERS), len(REVEALERS), bounty["queue_head"])
        paid = alpha["reward_wei"] + charlie["reward_wei"]
        self.report.check(section, "paid_wei equals the two rewards and remaining_wei the rest",
                          bounty["paid_wei"] == paid and bounty["remaining_wei"] == BUDGET - paid,
                          f"paid {paid}", f"paid {bounty['paid_wei']} remaining {bounty['remaining_wei']}")

    def phase_lapse(self) -> None:
        section = "7. Lapse of the unrevealed claim"
        if self.done("lapsed"):
            return
        golf = self.claim("golf")
        self.revert_check(section, "golf's claim cannot lapse before its reveal deadline", "stranger",
                          "lapse_claim", [self.sponsor, self.bounty_id, self.state["seq"]["golf"]])
        self.revert_check(section, "the bounty cannot be closed while a sealed claim is unsettled",
                          "stranger", "close_bounty", [self.sponsor, self.bounty_id])
        self.chain.sleep_until(golf["reveal_due"] + 2, "golf's reveal deadline")
        self.tx("stranger", "lapse_claim", [self.sponsor, self.bounty_id, self.state["seq"]["golf"]],
                label="stranger lapses golf's claim", section=section)
        golf = self.claim("golf")
        self.report.check(section, "golf's claim lapsed and its stake was forfeited",
                          golf["status"] == "lapsed" and golf["stake_wei"] == 0, "lapsed",
                          f"{golf['status']} ({golf['reason']})")
        self.report.sections.setdefault("6. AI review in queue order", {}).setdefault("claims", {})["golf"] = golf
        self.mark("lapsed")

    def expected_credits(self) -> dict:
        """What every account's credit must have grown by once the bounty is closed."""
        claims = {h: self.claim(h) for h in HUNTERS}
        penalty = STAKE * DUPLICATE_FORFEIT_BPS // 10_000
        paid = sum(c["reward_wei"] for c in claims.values())
        forfeits = 4 * STAKE + penalty  # delta, echo, foxtrot and golf in full, bravo's penalty
        return {
            "alpha": claims["alpha"]["reward_wei"] + STAKE,
            "bravo": STAKE - penalty,
            "charlie": claims["charlie"]["reward_wei"] + STAKE,
            "delta": 0, "echo": 0, "foxtrot": 0, "golf": 0, "stranger": 0,
            # the unspent budget, every forfeited stake, and the escrow the hostile brief never locked
            "sponsor": (BUDGET - paid) + forfeits + BAD_BUDGET,
        }

    def phase_close(self) -> None:
        section = "8. Close and settlement"
        if self.done("closed"):
            return
        hunt_until = int(self.state["hunt_until"])
        self.chain.sleep_until(hunt_until + 2, "the hunting deadline")
        self.tx("stranger", "close_bounty", [self.sponsor, self.bounty_id],
                label="stranger closes the bounty", section=section)
        self.mark("closed")
        bounty = self.bounty()
        claims = {h: self.claim(h) for h in HUNTERS}
        paid = sum(c["reward_wei"] for c in claims.values())
        penalty = STAKE * DUPLICATE_FORFEIT_BPS // 10_000
        forfeits = 4 * STAKE + penalty
        self.report.check(section, "the bounty is closed with the rewards-paid settlement",
                          bounty["status"] == "closed" and bounty["settlement"] == "rewards_paid_remainder_returned",
                          "closed / rewards_paid_remainder_returned", f"{bounty['status']} / {bounty['settlement']}")
        self.report.check(section, "paid + returned equals the budget",
                          bounty["paid_wei"] == paid and bounty["returned_wei"] == BUDGET - paid
                          and bounty["remaining_wei"] == 0, f"paid {paid}, returned {BUDGET - paid}",
                          f"paid {bounty['paid_wei']}, returned {bounty['returned_wei']}")
        self.report.check(section, "forfeited stakes equal four full stakes plus the duplicate penalty",
                          bounty["forfeited_wei"] == forfeits, forfeits, bounty["forfeited_wei"])
        expected = self.expected_credits()
        self.state["expected_credit"] = expected
        self.save()
        for name, wei in expected.items():
            self.report.check(section, f"{name} credit grew by exactly the settlement",
                              self.credit_gain(name) == wei, wei, self.credit_gain(name))
        accounting = self.accounting()
        self.report.check(section, "nothing from this run stays locked",
                          self.delta(accounting, "total_locked_budgets") == 0
                          and self.delta(accounting, "total_locked_stakes") == 0, "0 / 0",
                          f"{self.delta(accounting, 'total_locked_budgets')} / "
                          f"{self.delta(accounting, 'total_locked_stakes')}")
        total = BUDGET + BAD_BUDGET + len(HUNTERS) * STAKE
        self.report.check(section, "this run's liabilities are exactly its deposits",
                          self.delta(accounting, "accounted_liabilities") == total, total,
                          self.delta(accounting, "accounted_liabilities"))
        self.revert_check(section, "hunting after the close is refused", "stranger", "file_claim",
                          [self.sponsor, self.bounty_id, self.commitment_for("alpha")])
        self.revert_check(section, "a second close is refused", "stranger", "close_bounty",
                          [self.sponsor, self.bounty_id])

    def phase_views(self) -> None:
        section = "9. Index, bundle and standing"
        bundle = self.bundle()
        singles = [self.claim(h) for h in HUNTERS]
        self.report.check(section, "bundle claims equal the seven get_claim reads",
                          bundle["claims"] == singles, "identical", "identical" if bundle["claims"] == singles else "differ")
        self.report.check(section, "bundle findings equal get_findings",
                          bundle["findings"] == self.view("get_findings", [self.sponsor, self.bounty_id])["entries"],
                          "identical", "see bundle")
        entry = self.find_in_index()
        self.report.check(section, "the index shows the bounty as closed",
                          entry is not None and entry["status"] == "closed", "closed",
                          entry["status"] if entry else "not found")
        base = self.state["standing_baseline"]["standing"]
        claims = {h: self.claim(h) for h in HUNTERS}
        paid = sum(c["reward_wei"] for c in claims.values())
        penalty = STAKE * DUPLICATE_FORFEIT_BPS // 10_000

        def changed(name: str, **expected: int) -> None:
            now = self.standing(name)
            diff = {k: now[k] - base[name][k] for k in now}
            wanted = {k: v for k, v in expected.items()}
            observed = {k: diff[k] for k in wanted}
            self.report.check(section, f"{name} standing changed exactly as expected",
                              observed == wanted, wanted, observed)

        changed("sponsor", bounties_opened=1, bounties_closed=1, claims_received=len(HUNTERS),
                budget_escrowed_wei=BUDGET, rewards_paid_wei=paid,
                forfeits_collected_wei=4 * STAKE + penalty)
        changed("alpha", claims_filed=1, claims_accepted=1, earned_wei=claims["alpha"]["reward_wei"])
        changed("bravo", claims_filed=1, claims_duplicate=1, stakes_forfeited_wei=penalty)
        changed("charlie", claims_filed=1, claims_accepted=1, earned_wei=claims["charlie"]["reward_wei"])
        changed("delta", claims_filed=1, claims_rejected=1, stakes_forfeited_wei=STAKE)
        changed("echo", claims_filed=1, claims_rejected=1, stakes_forfeited_wei=STAKE)
        changed("foxtrot", claims_filed=1, claims_disqualified=1, stakes_forfeited_wei=STAKE)
        changed("golf", claims_filed=1, claims_lapsed=1, stakes_forfeited_wei=STAKE)

    def settled_balance(self, name: str) -> int:
        """Native balance once it stops moving (the withdrawal transfer and fee refund have landed)."""
        deadline = time.time() + 240
        last = self.chain.balance(name)
        while time.time() < deadline:
            time.sleep(BALANCE_SETTLE_SECONDS)
            current = self.chain.balance(name)
            if current == last:
                return current
            last = current
        return last

    def phase_withdraw(self) -> None:
        section = "10. Native GEN withdrawals"
        for name in ["sponsor", *HUNTERS, "stranger"]:
            wei = self.credit(name)
            if wei == 0 or self.state.setdefault("withdrawn", {}).get(name):
                continue
            before = self.chain.balance(name)
            record = self.tx(name, "withdraw_credit", [], label=f"{name} withdraws credit", section=section)
            self.report.check(section, f"{name} withdraw_credit succeeded",
                              record.result == "FINISHED_WITH_RETURN", "FINISHED_WITH_RETURN",
                              record.result or record.note)
            after = self.settled_balance(name)
            gained = after - before
            # The caller pays the v0.6 transaction fee from its native balance, so the balance
            # grows by the credit minus the net fee (fee deposit less the refund of the unused part).
            net_fee = wei - gained
            self.report.check(section, f"{name} received {wei} wei net of the transaction fee",
                              0 <= net_fee <= MAX_NET_FEE,
                              f"gained = {wei} - net_fee with 0 <= net_fee <= {MAX_NET_FEE}",
                              f"gained {gained} (net_fee {net_fee})")
            self.report.check(section, f"{name} ledger credit cleared", self.credit(name) == 0, 0,
                              self.credit(name))
            self.state["withdrawn"][name] = True
            self.save()
        for name in ("delta", "golf"):
            self.revert_check(section, f"{name} has nothing to withdraw", name, "withdraw_credit", [])
        accounting = self.accounting()
        leftovers = sum(int(v) for v in self.state["credit_baseline"].values())
        liabilities_delta = self.delta(accounting, "accounted_liabilities") + leftovers
        self.report.check(section, "no liabilities remain from this run (change since run start)",
                          liabilities_delta == 0, 0, liabilities_delta)
        self.report.sections[section] = {"accounting": accounting}

    def run(self) -> None:
        for phase in (self.phase_funding, self.phase_hostile_brief, self.phase_open, self.phase_file,
                      self.phase_reveal, self.phase_review, self.phase_lapse, self.phase_close,
                      self.phase_views, self.phase_withdraw):
            phase()


# -------------------------------------------------------------------------------- report


def write_report(report: Report, directory: Path, contract: str, base_url: str) -> tuple[Path, Path]:
    directory.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    json_path = directory / f"live-e2e-{stamp}.json"
    md_path = directory / f"live-e2e-{stamp}.md"
    passed = sum(1 for c in report.checks if c.passed)
    failed = len(report.checks) - passed
    payload = {
        "started": report.started, "finished": report.finished, "contract": contract,
        "fixture_base_url": base_url, "environment": report.environment,
        "passed": passed, "failed": failed, "fatal": report.fatal,
        "checks": [c.__dict__ for c in report.checks],
        "transactions": [dict(t.__dict__, link=t.link) for t in report.txs],
        "sections": report.sections,
    }
    json_path.write_text(json.dumps(payload, indent=2, default=str))

    verdict = "PASS" if report.all_passed else "FAIL"
    lines = [
        f"# Waymark live end-to-end report - {verdict}", "",
        "- Network: GenLayer Studionet",
        f"- Contract: [{contract}]({EXPLORER_ADDRESS}{contract})",
        f"- Started / finished (UTC): {report.started} / {report.finished}",
        f"- Checks: **{passed} passed, {failed} failed**",
        f"- Fixture base URL: `{base_url}`",
    ]
    for key, value in report.environment.items():
        lines.append(f"- {key}: `{value}`")
    if report.fatal:
        lines += ["", "## Run aborted", "", "```", report.fatal, "```"]
    lines += ["", "## Checks", "", "| Result | Section | Check | Expected | Observed |",
              "| --- | --- | --- | --- | --- |"]
    for check in report.checks:
        mark = "PASS" if check.passed else "**FAIL**"
        row = [mark, check.section, check.name, check.expected, check.observed]
        lines.append("| " + " | ".join(str(c).replace("|", "\\|").replace("\n", " ") for c in row) + " |")
    lines += ["", "## Transactions", "", "| # | Step | Account | Function | Result | Status | Seconds | Tx |",
              "| --- | --- | --- | --- | --- | --- | --- | --- |"]
    for number, tx in enumerate(report.txs, 1):
        link = f"[{tx.tx_hash[:12]}...]({tx.link})" if tx.tx_hash else (tx.note or "-")
        expected = " (expected revert)" if tx.expected == "revert" else ""
        lines.append(f"| {number} | {tx.label}{expected} | `{tx.account[:10]}...` | `{tx.function}` | "
                     f"{tx.result or '-'} | {tx.status or '-'} | {tx.seconds} | {link} |")
    review = report.sections.get("6. AI review in queue order", {}).get("claims", {})
    if review:
        lines += ["", "## What the validators decided", "",
                  "| Hunter | Status | Tier | Reward (wei) | Duplicate of | Confidence | Reason | Recorded finding | Rationale |",
                  "| --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
        for name, claim in review.items():
            finding = f"{claim['finding_title']} / {claim['finding_locus']}" if claim["finding_title"] else "-"
            row = [name, claim["status"], claim["tier"], claim["reward_wei"], claim["duplicate_of"] or "-",
                   claim["confidence"], claim["reason"] or claim["outcome"] or "-", finding,
                   claim["rationale"] or "-"]
            lines.append("| " + " | ".join(str(c).replace("|", "/").replace("\n", " ") for c in row) + " |")
    lines += ["", "## Notes", "",
              "- Pass/fail is decided from state read back from the contract, not from receipts.",
              "- `FINISHED_WITH_ERROR` on a step marked *expected revert* is the desired outcome.",
              "- Verdicts come from real validators and a real LLM; a failed review check can mean "
              "the model disagreed with the fixture, so read the rationale before suspecting the contract."]
    md_path.write_text("\n".join(lines) + "\n")
    return md_path, json_path


# ---------------------------------------------------------------------------------- main


def environment_info(chain_name: str) -> dict:
    info = {"python": platform.python_version(), "platform": platform.platform(),
            "network": chain_name, "git_commit": git_output("rev-parse", "HEAD") or "unknown",
            "contract_sha256": hashlib.sha256(CONTRACT_PATH.read_bytes()).hexdigest()}
    for package in ("genlayer-py", "genlayer-test"):
        try:
            from importlib.metadata import version
            info[package] = version(package)
        except Exception:  # noqa: BLE001
            info[package] = "not installed"
    return info


def load_state(path: Path, resume: str | None) -> tuple[dict, Path]:
    if resume:
        candidate = STATE_DIR / f"run-{resume}.json"
        if not candidate.exists():
            raise ChainError(f"No saved run {resume} in {STATE_DIR}")
        return json.loads(candidate.read_text()), candidate
    run_id = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d%H%M%S")
    state = {"run_id": run_id, "bounty_id": f"live-{run_id}", "salts": {n: new_salt() for n in HUNTERS},
             "keys": {}}
    keys_file = STATE_DIR / "accounts.json"
    if keys_file.exists():
        state["keys"] = json.loads(keys_file.read_text())
    return state, STATE_DIR / f"run-{run_id}.json"


def main(argv: list[str] | None = None, chain_factory: Callable | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    parser.add_argument("--address", default=os.environ.get("WAYMARK_ADDRESS"),
                        help="deployed Waymark contract (or env WAYMARK_ADDRESS)")
    parser.add_argument("--deploy", action="store_true", help="deploy contracts/waymark.py first")
    parser.add_argument("--fixture-base-url", default=os.environ.get("FIXTURE_BASE_URL"))
    parser.add_argument("--skip-fixture-check", action="store_true")
    parser.add_argument("--hunt-seconds", type=int, default=1800,
                        help="how long hunters may file claims after the bounty opens")
    parser.add_argument("--reveal-seconds", type=int, default=1800,
                        help="reveal window per claim, counted from the moment it was filed")
    parser.add_argument("--wait-seconds", type=int, default=900, help="per-transaction wait budget")
    parser.add_argument("--rpc-url", default=os.environ.get("GENLAYER_RPC_URL"))
    parser.add_argument("--resume", help="run id from a previous (interrupted) run")
    parser.add_argument("--check-only", action="store_true",
                        help="verify tooling, fixtures and RPC reachability, then stop")
    args = parser.parse_args(argv)

    report = Report()
    report.environment = environment_info("studionet")
    contract = args.address or ""
    base_url = ""
    exit_code = 1
    try:
        state, state_path = load_state(STATE_DIR / "accounts.json", args.resume)
        base_url = args.fixture_base_url and fixture_base_url(args.fixture_base_url) \
            or state.get("fixture_base_url") or fixture_base_url(None)
        state["fixture_base_url"] = base_url
        fixtures = load_fixtures(base_url, verify=not args.skip_fixture_check)
        log(f"fixtures verified at {base_url}")
        if not contract and not args.deploy and not chain_factory:
            raise ChainError("Pass --address of your deployed Waymark contract, or use --deploy.")
        chain = (chain_factory(state) if chain_factory
                 else GenLayerChain(contract or "0x" + "0" * 40, state, args.rpc_url, args.wait_seconds))
        if args.deploy and not chain_factory:
            log("deploying contracts/waymark.py")
            contract = chain.deploy(CONTRACT_PATH.read_text())
            chain.contract = contract
            log(f"deployed at {contract}")
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        (STATE_DIR / "accounts.json").write_text(json.dumps(state["keys"], indent=2))
        info = chain.read("get_info", [])
        report.check("0. Preflight", "contract answers get_info as Waymark", info.get("name") == "Waymark",
                     "Waymark", info.get("name"))
        report.environment["contract_version"] = info.get("version")
        features = list(info.get("features") or [])
        report.check("0. Preflight", "contract is v0.1.x with every AI feature",
                     str(info.get("version", "")).startswith("0.1.")
                     and all(f in features for f in REQUIRED_FEATURES),
                     f"0.1.x with {REQUIRED_FEATURES}", f"{info.get('version')} with {features}")
        if args.check_only:
            scenario = Scenario(chain, report, fixtures, state, args.hunt_seconds, args.reveal_seconds,
                                state_path)
            scenario.print_funding_plan()
            try:
                page = chain.read("list_bounties", [0, 1])
                count = chain.read("get_bounty_count", [])
                standing = chain.read("get_standing", [chain.address("sponsor")])
                report.check("0. Preflight", "read API answers (index, count, standing)",
                             "entries" in page and int(count) >= 0 and "bounties_opened" in standing,
                             "list_bounties / get_bounty_count / get_standing", "answered")
            except Exception as error:  # noqa: BLE001
                report.check("0. Preflight", "read API answers (index, count, standing)",
                             False, "answered", f"{type(error).__name__}: {error}")
            log("check-only run finished: tooling, fixtures and contract are reachable")
            return 0 if report.all_passed else 1
        scenario = Scenario(chain, report, fixtures, state, args.hunt_seconds, args.reveal_seconds,
                            state_path)
        scenario.run()
        exit_code = 0 if report.all_passed else 1
    except ChainError as error:
        report.fatal = str(error)
        exit_code = 2
    except KeyboardInterrupt:
        report.fatal = "Interrupted. Resume with --resume " + (locals().get("state", {}) or {}).get("run_id", "")
        exit_code = 130
    except Exception:  # noqa: BLE001
        report.fatal = traceback.format_exc()
        exit_code = 2
    finally:
        report.finished = utc_now()
        if report.checks or report.fatal:
            md_path, json_path = write_report(report, REPORT_DIR, contract or "(none)", base_url)
            log(f"report written: {os.path.relpath(md_path)} and {json_path.name}")
        if report.fatal:
            log("ABORTED: " + report.fatal.strip().splitlines()[-1])
        passed = sum(1 for c in report.checks if c.passed)
        log(f"{passed}/{len(report.checks)} checks passed")
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
