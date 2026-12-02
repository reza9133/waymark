"""Unit tests for ``GenLayerChain`` in scripts/live_e2e.py, the only part of the live runner that
talks to Studionet.

The runner's first contact with the real network is a 60 to 70 minute run, so everything about
how it prices, sends, retries and funds transactions is pinned down here, offline:

* a write is priced with ``estimate_transaction_fees_for_write`` and those fees are sent;
* a write whose simulation fails falls back to ``estimate_transaction_fees``;
* a deployment sends the generic estimate, and a deployment that errored is fatal;
* a rate limit (``HTTP 429``) is waited out and retried, within bounds, and requests are spaced
  at least ``MIN_RPC_GAP_SECONDS`` apart;
* every test account, ``stranger`` included, is funded with a 1 GEN fee buffer.

No network, no real sleeping: the fake client checks every call against the real signatures of
genlayer-py 0.19.0, so a keyword that the library does not accept fails here and not in the
Codespace. The wall clock is replaced by a fake one that ``sleep`` advances.
"""

import inspect
import io
import json
import urllib.error
import urllib.request
from email.message import Message
from types import SimpleNamespace

import genlayer_py
import pytest
from eth_account import Account
from genlayer_py import create_client as real_create_client
from genlayer_py.chains import studionet

import scripts.live_e2e as live

CONTRACT = "0x" + "12" * 20
DEPLOYED = "0x" + "34" * 20
TX_HASH = "0x" + "ab" * 32
DEPLOY_HASH = "0x" + "cd" * 32
FOR_WRITE_FEES = {"estimate": "for_write"}
GENERIC_FEES = {"estimate": "generic"}
GEN = 10**18

SUCCESS_RECEIPT = {
    "status_name": "FINALIZED",
    "result_name": "MAJORITY_AGREE",
    "consensus_data": {"leader_receipt": [{"execution_result": "SUCCESS"}]},
}
DEPLOY_RECEIPT = {**SUCCESS_RECEIPT, "contract_address": DEPLOYED}


class Clock:
    """A fake wall clock: ``sleep`` advances it instantly and is recorded."""

    def __init__(self):
        self.now = 1000.0
        self.sleeps = []

    def monotonic(self):
        return self.now

    def time(self):
        return self.now

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.now += seconds


class FakeClient:
    """Stands in for GenLayerClient. Calls are recorded, with the time they were made, and every
    keyword is bound against the signature of the real genlayer-py client."""

    def __init__(self, real, clock):
        self._real = real
        self._clock = clock
        self.calls = []  # (method, kwargs, clock time)
        self.for_write_error = None
        self.write_errors = []  # one is raised per write_contract call until the list is empty
        self.deploy_errors = []
        self.deploy_receipt = DEPLOY_RECEIPT
        self.receipt = SUCCESS_RECEIPT

    def _record(self, method, kwargs):
        inspect.signature(getattr(self._real, method)).bind(**kwargs)  # TypeError: not a real keyword
        self.calls.append((method, kwargs, self._clock.now))

    def calls_to(self, method):
        return [kwargs for name, kwargs, _ in self.calls if name == method]

    def times_of(self, method):
        return [at for name, _, at in self.calls if name == method]

    @property
    def methods(self):
        return [name for name, _, _ in self.calls]

    def estimate_transaction_fees_for_write(self, **kwargs):
        self._record("estimate_transaction_fees_for_write", kwargs)
        if self.for_write_error is not None:
            raise self.for_write_error
        return FOR_WRITE_FEES

    def estimate_transaction_fees(self, **kwargs):
        self._record("estimate_transaction_fees", kwargs)
        return GENERIC_FEES

    def write_contract(self, **kwargs):
        self._record("write_contract", kwargs)
        if self.write_errors:
            raise self.write_errors.pop(0)
        return TX_HASH

    def deploy_contract(self, **kwargs):
        self._record("deploy_contract", kwargs)
        if self.deploy_errors:
            raise self.deploy_errors.pop(0)
        return DEPLOY_HASH

    def wait_for_transaction_receipt(self, **kwargs):
        self._record("wait_for_transaction_receipt", kwargs)
        return self.deploy_receipt if kwargs["transaction_hash"] == DEPLOY_HASH else self.receipt

    def read_contract(self, **kwargs):
        self._record("read_contract", kwargs)
        return {}


@pytest.fixture(scope="module")
def real_client():
    """A real genlayer-py client (creating one does no network I/O), used only for signatures."""
    return real_create_client(chain=studionet, account=Account.create())


@pytest.fixture
def env(monkeypatch, tmp_path, real_client):
    clock = Clock()
    monkeypatch.setattr(live, "time", SimpleNamespace(
        monotonic=clock.monotonic, time=clock.time, sleep=clock.sleep))
    monkeypatch.setattr(live, "STATE_DIR", tmp_path / ".live")  # receipts are dumped here
    client = FakeClient(real_client, clock)
    monkeypatch.setattr(genlayer_py, "create_client", lambda **kwargs: client)
    chain = live.GenLayerChain(CONTRACT, {"keys": {}}, "https://rpc.test", wait_seconds=40)
    return SimpleNamespace(chain=chain, client=client, clock=clock)


def backoff(attempts):
    """The back-off sleeps expected between ``attempts`` consecutive transient failures."""
    return [5 * (n + 1) for n in range(attempts)]


def backoffs(env):
    """The retry back-off sleeps that happened. Waits of at most MIN_RPC_GAP_SECONDS are the
    request spacing, which is tested separately."""
    return [seconds for seconds in env.clock.sleeps if seconds > live.MIN_RPC_GAP_SECONDS]


# ------------------------------------------------------------------------------------- write


def test_write_is_priced_with_the_write_estimate_and_sends_those_fees(env):
    chain, client = env.chain, env.client
    record = chain.write("alpha", "reveal_claim", ["0xabc", 3], value=7, label="alpha reveals")

    assert client.methods == [
        "estimate_transaction_fees_for_write", "write_contract", "wait_for_transaction_receipt"]
    (estimate,) = client.calls_to("estimate_transaction_fees_for_write")
    assert estimate["address"] == CONTRACT and estimate["function_name"] == "reveal_claim"
    assert estimate["args"] == ["0xabc", 3] and estimate["value"] == 7
    assert estimate["account"] is chain.accounts["alpha"]

    (sent,) = client.calls_to("write_contract")
    assert sent["fees"] is FOR_WRITE_FEES
    assert sent["address"] == CONTRACT and sent["function_name"] == "reveal_claim"
    assert sent["args"] == ["0xabc", 3] and sent["value"] == 7
    assert sent["account"] is chain.accounts["alpha"]
    assert not client.calls_to("estimate_transaction_fees")

    assert record.tx_hash == TX_HASH and record.label == "alpha reveals"
    assert record.result == "FINISHED_WITH_RETURN" and record.succeeded is True
    assert record.status == "FINALIZED"


def test_write_falls_back_to_the_generic_estimate_when_the_write_estimate_raises(env):
    chain, client = env.chain, env.client
    client.for_write_error = RuntimeError("execution reverted: simulation failed")

    record = chain.write("stranger", "close_bounty", ["0xsponsor", "b"], expect="revert")

    assert client.methods == [
        "estimate_transaction_fees_for_write", "estimate_transaction_fees", "write_contract",
        "wait_for_transaction_receipt"]
    (sent,) = client.calls_to("write_contract")
    assert sent["fees"] is GENERIC_FEES
    assert sent["account"] is chain.accounts["stranger"]
    assert record.tx_hash == TX_HASH


def test_a_non_transient_write_error_is_not_retried(env):
    client = env.client
    client.write_errors = [RuntimeError("execution reverted")]

    record = env.chain.write("alpha", "reveal_claim", [], expect="success")

    assert len(client.calls_to("write_contract")) == 1
    assert backoffs(env) == []
    assert record.result == "SUBMISSION_ERROR" and "execution reverted" in record.note
    assert not client.calls_to("wait_for_transaction_receipt")


# ---------------------------------------------------------------------------------- deploy


def test_deploy_sends_the_generic_fee_estimate_and_returns_the_address(env):
    chain, client = env.chain, env.client
    code = "# v0.4.0\n# { \"Depends\": \"py-genlayer:test\" }\n"

    address = chain.deploy(code)

    assert address == DEPLOYED
    assert client.methods == [
        "estimate_transaction_fees", "deploy_contract", "wait_for_transaction_receipt"]
    assert client.calls_to("estimate_transaction_fees") == [{}]
    (sent,) = client.calls_to("deploy_contract")
    assert sent == {"code": code, "args": [], "account": chain.accounts["sponsor"],
                    "fees": GENERIC_FEES}
    assert sent["fees"] is GENERIC_FEES and sent["account"] is chain.accounts["sponsor"]
    (waited,) = client.calls_to("wait_for_transaction_receipt")
    assert waited["transaction_hash"] == DEPLOY_HASH and waited["wait_until"] == "finalized"


@pytest.mark.parametrize("receipt", [
    {"status_name": "FINALIZED",
     "consensus_data": {"leader_receipt": [{"execution_result": "ERROR"}]}},
    {"status_name": "FINALIZED", "tx_execution_result_name": "FINISHED_WITH_ERROR"},
], ids=["leader receipt says ERROR", "top-level result says FINISHED_WITH_ERROR"])
def test_a_deployment_that_finished_with_an_error_is_fatal(env, receipt):
    env.client.deploy_receipt = {**receipt, "contract_address": DEPLOYED}

    with pytest.raises(live.ChainError, match=f"Deployment {DEPLOY_HASH} finished with an error"):
        env.chain.deploy("# v0.4.0\n")


def test_a_finalized_deployment_without_an_address_is_fatal(env):
    env.client.deploy_receipt = SUCCESS_RECEIPT

    with pytest.raises(live.ChainError, match="contract address could not be read"):
        env.chain.deploy("# v0.4.0\n")


# ----------------------------------------------------------------------------------- retries


class HttpResponse:
    def __init__(self, payload):
        self._body = json.dumps(payload).encode()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self):
        return self._body


def http_error(code, reason, body=b"slow down"):
    return urllib.error.HTTPError("https://rpc.test", code, reason, Message(), io.BytesIO(body))


def script_urlopen(monkeypatch, outcomes):
    """urlopen returns or raises each outcome in turn (the last one repeats). Returns the log."""
    log = []

    def fake(request, timeout=None):
        log.append(request)
        outcome = outcomes[min(len(log), len(outcomes)) - 1]
        if isinstance(outcome, Exception):
            raise outcome
        return HttpResponse(outcome)

    monkeypatch.setattr(urllib.request, "urlopen", fake)
    return log


def test_an_http_429_from_the_rpc_is_waited_out_and_retried(env, monkeypatch):
    log = script_urlopen(monkeypatch, [
        http_error(429, "Too Many Requests"), http_error(429, "Too Many Requests"),
        {"jsonrpc": "2.0", "id": 1, "result": hex(5 * GEN)},
    ])

    assert env.chain.balance("sponsor") == 5 * GEN

    assert len(log) == 3
    assert json.loads(log[0].data)["method"] == "eth_getBalance"
    assert backoffs(env) == backoff(2)


def test_a_persistent_http_429_gives_up_after_max_attempts(env, monkeypatch):
    log = script_urlopen(monkeypatch, [http_error(429, "Too Many Requests")])

    with pytest.raises(live.ChainError, match="HTTP 429"):
        env.chain.balance("sponsor")

    assert len(log) == live.MAX_ATTEMPTS
    assert backoffs(env) == backoff(live.MAX_ATTEMPTS - 1)


def test_an_http_400_from_the_rpc_is_not_retried(env, monkeypatch):
    log = script_urlopen(monkeypatch, [http_error(400, "Bad Request", b"nope")])

    with pytest.raises(live.ChainError, match="HTTP 400"):
        env.chain.balance("sponsor")

    assert len(log) == 1 and backoffs(env) == []


def test_a_rate_limited_write_is_retried_with_the_same_fees(env):
    chain, client = env.chain, env.client
    client.write_errors = [RuntimeError("HTTP 429 Too Many Requests")]

    record = chain.write("bravo", "file_claim", ["0xsponsor", "b", "0xcommit"])

    sent = client.calls_to("write_contract")
    assert len(sent) == 2 and sent[0] == sent[1] and sent[1]["fees"] is FOR_WRITE_FEES
    assert len(client.calls_to("estimate_transaction_fees_for_write")) == 1  # priced once
    assert backoffs(env) == backoff(1)
    assert record.tx_hash == TX_HASH and record.result == "FINISHED_WITH_RETURN"


def test_a_persistently_rate_limited_write_is_reported_not_raised(env):
    client = env.client
    client.write_errors = [RuntimeError("HTTP 429 Too Many Requests")] * 10

    record = env.chain.write("bravo", "file_claim", [])

    assert len(client.calls_to("write_contract")) == live.MAX_ATTEMPTS
    assert record.result == "SUBMISSION_ERROR" and "429" in record.note
    assert record.tx_hash == ""
    assert backoffs(env) == backoff(live.MAX_ATTEMPTS - 1)


def test_a_rate_limited_deployment_is_retried_with_the_same_fees(env):
    client = env.client
    client.deploy_errors = [RuntimeError("HTTP 429 Too Many Requests"),
                            RuntimeError("Bad gateway")]

    assert env.chain.deploy("# v0.4.0\n") == DEPLOYED

    sent = client.calls_to("deploy_contract")
    assert len(sent) == 3 and all(call["fees"] is GENERIC_FEES for call in sent)
    assert len(client.calls_to("estimate_transaction_fees")) == 1
    assert backoffs(env) == backoff(2)


# ------------------------------------------------------------------------------- throttling


def test_the_minimum_gap_between_rpc_requests_is_at_least_one_and_a_half_seconds():
    assert live.MIN_RPC_GAP_SECONDS >= 1.5


def test_back_to_back_requests_are_spaced_by_the_minimum_gap(env):
    for _ in range(3):
        env.chain._throttle()

    assert len(env.clock.sleeps) == 2
    assert all(gap >= live.MIN_RPC_GAP_SECONDS for gap in env.clock.sleeps)


def test_the_fee_estimate_and_the_write_it_prices_are_a_full_gap_apart(env):
    env.chain.write("alpha", "reveal_claim", [])
    env.chain.write("alpha", "reveal_claim", [])

    estimates = env.client.times_of("estimate_transaction_fees_for_write")
    writes = env.client.times_of("write_contract")
    sends = sorted(estimates + writes)
    assert len(sends) == 4
    assert all(later - earlier >= live.MIN_RPC_GAP_SECONDS
               for earlier, later in zip(sends, sends[1:]))


# ----------------------------------------------------------------------------------- funding


class NamesOnlyChain(live.Chain):
    def address(self, name):
        return "0x" + name.encode().hex().ljust(40, "0")[:40]


def scenario():
    state = {"bounty_id": "live-test", "salts": {}}
    return live.Scenario(NamesOnlyChain(), live.Report(), {}, state, 1800, 1800, None)


def test_every_test_account_is_funded_with_a_one_gen_fee_buffer():
    needs = scenario().funding_needs()

    assert live.FEE_BUFFER == 10**18
    assert set(needs) == {"sponsor", *live.HUNTERS, "stranger"}
    for name, wei in needs.items():
        assert wei >= 10**18, f"{name} must hold at least 1 GEN for transaction fees"


def test_the_buffer_is_on_top_of_what_each_account_deposits():
    needs = scenario().funding_needs()

    assert needs["stranger"] == 10**18  # deposits nothing: the buffer is all it needs
    assert needs["sponsor"] == live.BUDGET + live.BAD_BUDGET + 10**18
    for hunter in live.HUNTERS:
        assert needs[hunter] >= live.STAKE + 10**18


def test_the_funded_accounts_are_exactly_the_accounts_the_chain_signs_with(env):
    assert set(env.chain.accounts) == set(scenario().funding_needs())
