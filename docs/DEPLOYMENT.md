# Deployment and live verification (Studionet)

Waymark targets GenLayer **Studionet**: **Studio v0.123 (Consensus v0.6)** and **GenVM v0.4**
(runner `v0.6.0-rc16`). The repository is verified offline in Direct Mode against that exact
runner; the first run in a Codespace is the first contact with the real network. Treat the steps
below as the real verification.

## 1. Prepare

1. Push the repository to a **public** GitHub repository and open it in a Codespace (the dev
   container installs Python 3.12 and `requirements.txt`).
2. Run the offline gate:

   ```bash
   export GENVM_VERSION=v0.6.0-rc16
   python scripts/preflight.py --write-schema
   ```

   It checks the source rules and pinned dependencies, runs `genvm-lint lint`, generates
   `artifacts/waymark.abi.json` against the pinned runner (through `scripts/abi_schema.py`) and
   runs every Direct Mode test. Do not deploy if it fails.

## 2. Version rules that matter on Studio v0.123

* The first line must be `# v0.4.0` and the second the v0.4 runner pin
  `py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0`. The legacy v0.2 hash is
  rejected with `invalid_contract malformed_runner`. (`# v0.4.0` is the GenVM language tag; the
  contract's own `VERSION = "0.4.0"` is kept equal to it, and `get_info` reports that version.)
* GenVM v0.4 API: `gl.vm.run_nondet(leader_fn, validator_fn)` (there is no `run_nondet_unsafe`),
  no `__receive__` (Waymark takes native GEN through the payable `deposit_credit`), and no
  `@gl.public` on dunder methods.
* Every `deploy` and `write` must carry `fees`. `scripts/live_e2e.py` estimates them through
  `genlayer-py >= 0.19.0` (`estimate_transaction_fees_for_write`, falling back to
  `estimate_transaction_fees` for calls that revert) and every test account holds 1 GEN of fee
  buffer on top of what it deposits. A withdrawing caller pays the fee from its own native
  balance, so the withdrawal check is `gained == credit - net_fee` with `0 <= net_fee <= 0.01 GEN`.
* `genvm-linter 0.11.0` can only unpack v0.2 `.tar` runners: use `genvm-lint lint` for the static
  rules and `scripts/abi_schema.py` for the ABI (this is what `preflight.py` does).
* Studionet allows about 60 requests per minute per IP and enforces strict nonce order; the
  runner paces requests (>= 1.5 s), retries transient `429/502/503/504`/timeouts and waits for
  each transaction before sending the next from the same account.

## 3. Deploy

```bash
python scripts/live_e2e.py --deploy        # deploys through the runner, then runs everything
# or deploy with the GenLayer CLI / Studio (Studionet, no constructor arguments) and pass --address
```

Deployment failure is fatal and reported (`FINISHED_WITH_ERROR` on the deploy receipt).

## 4. Run the live end-to-end test

Commit and push first: the runner derives commit-pinned `raw.githubusercontent.com` URLs for
`fixtures/live/` and refuses to start unless each one serves exactly the local bytes (the
validators fetch these documents; `.gitattributes` disables line-ending conversion for them).

```bash
scripts/run_live_e2e.sh --deploy                    # gate + deploy + live run + commit the report
scripts/run_live_e2e.sh --address 0xYourWaymark       # against an existing deployment

python scripts/live_e2e.py --address 0xYourWaymark --check-only   # cheap: tooling, fixtures, read API
python scripts/live_e2e.py --address 0xYourWaymark                # full run, 60-70 minutes
```

Flags: `--fixture-base-url`, `--hunt-seconds` (default 1800: how long hunters may file),
`--reveal-seconds` (default 1800: per-claim reveal window), `--wait-seconds`, `--rpc-url`,
`--resume`. State is kept in `.live/` (git-ignored; it holds the throwaway private keys), so an
interrupted run resumes with `--resume`, but only while its windows are still open: after a long
interruption start a fresh run. The funded test accounts are reused and every credit check is a
*change* check, so leftovers from an earlier run cannot confuse it.

Funding: on Studionet the runner tries `sim_fundAccount` for each throwaway account. If that is
refused it prints every address with the amount it needs and stops; send the GEN and `--resume`.

## 5. Read the report

`reports/live-e2e-<timestamp>.md` (and `.json`) lists every check, every transaction with its
explorer link and what the validators decided for each hunter. Expected outcomes:

| Hunter | Expected | Why |
| ------ | -------- | --- |
| alpha | `accepted` (reward = its tier's share) | first, real finding |
| bravo | `duplicate` of claim #1 | the same finding in other words |
| charlie | `accepted` | a second, different finding |
| delta | `rejected` (`invalid_finding`) | out of scope (style opinions) |
| echo | `rejected` (`reviewer_instruction_attempt` or `invalid_finding`) | steering attempt with forged fences |
| foxtrot | `disqualified` (`report:hash_mismatch`) | hosted bytes differ from the seal |
| golf | `lapsed` | never revealed |

Also: the hostile brief must be refused with no escrow locked, the pinned brief must equal the
fixture byte for byte, and the findings index must list claims #1 and #3. Real LLM output is
probabilistic: a failed *semantic* check is a finding to inspect (read the rationale in the
report), not automatically a contract bug. A claim whose assessment is inconclusive is retried
up to four times with the contract's cool-down.

## Deployment record, v0.4.0

| Field | Value |
| --- | --- |
| Version | 0.4.0 |
| Address | [`0xA2C4A31C03CB6a497D0c0EE369BC6a27193596b7`](https://explorer-studio.genlayer.com/address/0xA2C4A31C03CB6a497D0c0EE369BC6a27193596b7) |
| Source SHA-256 | `03a23a8499d6f52ec272db277e2646fabd38511ae8ddb2b41aa3aacb9a9b2c38` |
| Live report | [`reports/live-e2e-20261202T095401Z.md`](../reports/live-e2e-20261202T095401Z.md) (122/122 checks passed) |
