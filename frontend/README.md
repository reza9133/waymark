# Waymark frontend

A multi-page, light-theme web app for the **Waymark** Intelligent Contract on **GenLayer Studionet**.

- Contract: [`0xA2C4A31C03CB6a497D0c0EE369BC6a27193596b7`](https://explorer-studio.genlayer.com/address/0xA2C4A31C03CB6a497D0c0EE369BC6a27193596b7)
- Source: <https://github.com/reza9133/waymark>
- Author on X: <https://x.com/amirhp771>

## What is in it

| Page | Route | What it does |
| --- | --- | --- |
| Home | `/` | Product story, live stats read from the contract, verdict table, embedded demo video |
| Bounties | `/bounties` | Live list (`list_bounties`), filter and search |
| Bounty | `/bounty/:sponsor/:id` | Overview, pinned brief, claims queue in filing order, findings index; reveal, review, lapse and close actions |
| Hunt | `/hunt` | Write a report, hash it, seal the commitment, stake, file; "My sealed claims" with reveal |
| Sponsor | `/sponsor` | Open a bounty with validation that mirrors the contract's rules, brief hashing, credit deposit |
| Account | `/account` | Credit balance, deposit, withdraw, standing for you or any address |
| Contract | `/contract` | `get_info`, `get_accounting` with solvency, deployment details, network add button |
| Docs | `/docs/:slug` | 13 documentation pages; the API reference is generated from the deployed ABI |
| Demo | `/demo` | Video player with chapters |

### Wallets (EIP-6963)

`src/wallet/WalletProvider.jsx` discovers wallets with `eip6963:requestProvider` / `eip6963:announceProvider`
and never touches `window.ethereum`. The wallet the user picks is the provider handed to `genlayer-js`.

- **Connect**: `eth_requestAccounts` on the chosen provider; silent restore on reload via `eth_accounts`.
- **Wrong network**: a banner plus a "Switch to GenLayer Studionet" dialog. `wallet_switchEthereumChain`, falling
  back to `wallet_addEthereumChain` (chain id 61999 / `0xF22F`). Write actions re-check the chain first, because
  the GenLayer SDK does not stop a Studio transaction from being signed on the wrong chain.
- **Disconnect**: clears state, listeners and the stored choice, and calls `wallet_revokePermissions` where the
  wallet supports it. EIP-1193 has no standard disconnect, so wallets without it just stop being used.

### Transactions

Writes go through `genlayer-js` (`estimateTransactionFeesForWrite` then `writeContract` with fees, which Studio
v0.123 requires), then the app polls the transaction until validators decide. The dialog shows each stage, and a
failed call surfaces the contract's own `[EXPECTED]` message when the node returns it.

### Practice mode

Footer link, or add `?practice=1`. A faithful in-browser model of the contract's rules (`src/lib/sim.js`)
replaces the chain: nothing is signed or sent, and verdicts come from a keyword simulation, **not** validators.
The wallet connection and network switch still use the real EIP-6963 code. The demo video is recorded this way.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # -> dist/
npm test           # unit tests
```

Node 20 or newer.

## Configure

Everything deployment-specific is in `src/config.js` (contract address, chain, links). If you redeploy the
contract, change `CONTRACT_ADDRESS` and rebuild. `src/lib/waymark.abi.json` is the ABI from
`artifacts/waymark.abi.json`; the docs API reference reads it.

## Deploy on Cloudflare Pages

| Setting | Value |
| --- | --- |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Node version | 20+ |

`public/_redirects` makes deep links work; `public/_headers` sets security and cache headers.

## Tests and what they cover

`npm test` runs:

- **Commitment vectors** produced by the repository's own `scripts/waymark_tools.py`: the browser's SHA-256 commitment
  (including non-ASCII reports) is byte-identical to the Python tool.
- Formatting, URL rules (mirroring the contract), error-message extraction.
- **Read path with the real SDK**: `genlayer-js` is pointed at a fake RPC that answers `gen_call` with
  calldata-encoded dicts, proving Map/bigint decoding and the `get_*` calls.
- Argument builders against the ABI (parameter count and order for every write).

The whole user flow (EIP-6963 connect, wrong-network prompt and switch, bounty reading, seal, deposit, file,
reveal, review, withdraw, disconnect) is exercised end to end by `scripts/make_demo_video.py` in practice mode.

**Not covered from the authoring environment:** writes against the live Studionet node, because it was not
reachable there. First smoke test on your machine: connect a real wallet, deposit 0.001 GEN on `/account`, withdraw it.

## Demo video

`public/demo/waymark-demo.mp4` is produced by `scripts/make_demo_video.py` (Playwright + ffmpeg): it records the built
site in practice mode with a mock EIP-6963 wallet, captions and a visible cursor.

```bash
npm run build && python3 scripts/make_demo_video.py   # needs: playwright (python), chromium, ffmpeg
FAST=1 python3 scripts/make_demo_video.py             # quick dry run, no video
```

### Playing the video

The demo player (`src/components/DemoPlayer.jsx`) downloads the MP4 once when you press play (with a progress bar) and plays it
from a `blob:` URL. That makes seeking and the chapter buttons work on any host, including ones that ignore HTTP Range
requests (a known problem with MP4 on some CDNs). In `src/config.js`, `DEMO_SOURCE = "youtube"` switches to a YouTube embed
instead; `DEMO_YOUTUBE_ID` is also used for the "Watch on YouTube" link.

## Brand

The Waymark mark (a trail "W" whose middle peak carries the first-finder pennant) is `public/favicon.svg` and
`src/components/Brand.jsx`. GenLayer logos in `public/brand/` come from the GenLayer media kit.

## License

MIT
