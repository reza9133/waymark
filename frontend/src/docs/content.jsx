import { Link } from "react-router-dom";
import abi from "../lib/waymark.abi.json";
import { ADD_CHAIN_PARAMS, CHAIN, CONTRACT_ADDRESS, LIMITS, LINKS } from "../config.js";

const Ext = ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children} ↗</a>;
const Callout = ({ kind = "", title, children }) => <div className={`callout ${kind}`}>{title && <p><b>{title}</b></p>}{children}</div>;
const Table = ({ head, rows }) => (
  <div className="tablewrap"><table><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
);

/* What each contract method does, who may call it, and when. Parameter names/types come from the ABI. */
const METHOD_DOC = {
  open_bounty: ["Sponsor", "Escrows the budget from your credit and starts the brief audit. Validators fetch the brief, require its SHA-256 to match, and audit it. Only an approved brief (confidence at or above the minimum) creates the bounty; the approved text is pinned on chain.", "AI step"],
  close_bounty: ["Anyone (sponsor alone if there are no claims)", "Settles the bounty once the queue is settled and hunting is over (or the review window has ended). Unspent budget returns to the sponsor as credit.", ""],
  file_claim: ["Hunter", "Files a sealed claim by commitment and locks the stake from your credit. The order of filing is the priority number. Returns the claim's sequence number.", ""],
  reveal_claim: ["The claim's hunter", "Reveals the report URL, report hash and salt before the reveal deadline. The contract recomputes the commitment and refuses a mismatch.", ""],
  review_claim: ["Anyone", "Reviews the head of the queue. Validators fetch the report, check its hash, and judge it against the pinned brief and findings index. Deterministic code turns the verdict into rewards, refunds or forfeits.", "AI step"],
  lapse_claim: ["Anyone", "Forfeits the stake of a sealed claim that was never revealed, after its reveal deadline.", ""],
  deposit_credit: ["Anyone", "Payable. Adds the sent GEN to your withdrawable credit on the contract.", ""],
  withdraw_credit: ["Anyone", "Pays out your entire available credit to your own address. The only place value leaves the contract.", ""],
  get_info: ["View", "Contract name, version and every limit used by the rules.", ""],
  get_accounting: ["View", "Totals of credits, locked budgets and locked stakes, the contract balance and a solvency flag.", ""],
  get_bounty_count: ["View", "Number of bounties ever opened.", ""],
  list_bounties: ["View", "Paged list of bounty summaries, newest first.", ""],
  get_bounty: ["View", "One bounty's full record.", ""],
  get_bounty_bundle: ["View", "Bounty, all its claims and its findings index in one call. Use this to avoid rate limits.", ""],
  get_brief: ["View", "The pinned brief text, its URL and its hash.", ""],
  get_claim: ["View", "One claim by sequence number.", ""],
  get_findings: ["View", "The AI-maintained findings index of accepted claims.", ""],
  get_available_credit: ["View", "Credit an address can withdraw or spend right now.", ""],
  get_standing: ["View", "Public counters for an address as sponsor and as hunter.", ""],
};

function ApiReference() {
  const names = Object.keys(abi.methods);
  const writes = names.filter((n) => !abi.methods[n].readonly), reads = names.filter((n) => abi.methods[n].readonly);
  const card = (n) => {
    const m = abi.methods[n], [who, what, tag] = METHOD_DOC[n] || ["", "", ""];
    return (
      <div className="method" key={n} id={n}>
        <header><code>{n}({m.params.map(([p]) => p).join(", ")})</code>{m.payable && <span className="chip warn">payable</span>}{tag && <span className="chip info">{tag}</span>}<span className="chip">returns {m.ret}</span></header>
        <div className="body"><p><b>Caller:</b> {who}. {what}</p>
          {m.params.length > 0 && <div className="tablewrap"><table><thead><tr><th>Parameter</th><th>Type</th></tr></thead><tbody>{m.params.map(([p, t]) => <tr key={p}><td><code>{p}</code></td><td>{t}</td></tr>)}</tbody></table></div>}</div>
      </div>
    );
  };
  return (<>
    <h2 id="writes">Write methods</h2>
    <p>Writes are transactions. The frontend estimates GenLayer fees for the exact call, asks your wallet to sign, then follows the transaction until validators decide.</p>
    {writes.map(card)}
    <h2 id="views">View methods</h2>
    <p>Views are free reads over <code>gen_call</code> and need no wallet.</p>
    {reads.map(card)}
    <Callout kind="info" title="Addresses are text">Every <code>sponsor_text</code> or <code>owner_text</code> parameter is a 0x address as a string. The frontend lowercases them before sending; casing does not matter to the contract.</Callout>
  </>);
}

export const PAGES = [
  { slug: "overview", group: "Start", title: "What is Waymark", desc: "A first-finder bounty contract with semantic deduplication.", body: () => (<>
    <p className="lead">Waymark is an Intelligent Contract on GenLayer. A sponsor escrows a budget and publishes a brief. Hunters report problems. The <b>first</b> hunter to report a real problem is paid. A second hunter who reports the same problem in different words is not.</p>
    <h2 id="problem">The problem it solves</h2>
    <p>Bug bounties, errata hunts, audit contests and review programs share one failure: duplicates. Whoever decides what counts as "the same finding" holds all the power, and that decision is about <i>meaning</i>, which ordinary smart contracts cannot read.</p>
    <p>GenLayer's validators can. Each validator runs a language model independently and the network must reach consensus on the answer. Waymark uses that for exactly the part that needs judgment, and nothing else.</p>
    <h2 id="split">Who owns what</h2>
    <Table head={["Question", "Decided by"]} rows={[
      ["Is this brief in scope, tiered and free of instructions to the reviewer?", "Validators (AI, consensus)"],
      ["Is this report a real, in-scope problem, and which severity tier?", "Validators (AI, consensus)"],
      ["Is it the same problem as an earlier accepted finding?", "Validators (AI, consensus)"],
      ["Who filed first, and therefore who is reviewed first?", "Contract code"],
      ["How much is paid, refunded or forfeited, and when?", "Contract code"],
      ["Is a cited quote really in the brief? Do the hosted bytes match the sealed hash?", "Contract code and every validator"],
    ]} />
    <Callout title="Honest scope">Waymark records what a bounded validator assessment found. It does not certify that a finding is true in the world, models can be wrong, and there is no appeal. It runs on Studionet, a test network.</Callout>
    <h2 id="next">Where to go next</h2>
    <ul><li><Link to="/docs/quickstart">Quick start</Link>: connect a wallet and file your first claim.</li><li><Link to="/docs/lifecycle">Bounty lifecycle</Link>: every phase and deadline.</li><li><Link to="/docs/api">Contract API</Link>: every method, generated from the deployed ABI.</li></ul>
  </>) },

  { slug: "quickstart", group: "Start", title: "Quick start", desc: "From zero to a filed claim in ten minutes.", body: () => (<>
    <h2 id="wallet">1. Connect a wallet</h2>
    <p>Click <b>Connect wallet</b>. Waymark lists every installed wallet that announces itself via EIP-6963, so you choose exactly which one signs. See <Link to="/docs/wallets">Wallets and networks</Link>.</p>
    <h2 id="network">2. Switch to Studionet</h2>
    <p>If your wallet is on another network, Waymark shows a <b>Switch network</b> message. One click asks your wallet to switch, and to add GenLayer Studionet first if it is missing (chain id {CHAIN.id}).</p>
    <h2 id="gen">3. Get GEN</h2>
    <p>Studionet is a test network, so you need a little test GEN for the stake and for transaction fees. How to obtain it is up to GenLayer: check the <Ext href={LINKS.genlayerDocs}>official documentation</Ext> and community channels. No GEN yet? Use practice mode below to try the whole flow first.</p>
    <h2 id="hunt">4. Hunt</h2>
    <ol><li>Open a bounty and read its <b>brief</b> and <b>findings index</b>.</li><li>On <Link to="/hunt">Hunt</Link>, write one report and let the page hash it.</li><li><b>Seal</b> the commitment. Your salt is saved in this browser. Back it up.</li><li><b>Deposit</b> the stake as credit if needed, then <b>file</b>.</li><li>Host the report at an HTTPS URL, then <b>reveal</b> before the deadline.</li><li>Anyone triggers <b>review</b> when your claim reaches the head of the queue. If you are accepted, withdraw your credit on <Link to="/account">Account</Link>.</li></ol>
    <h2 id="practice">Try it without GEN</h2>
    <p><b>Practice mode</b> (footer link, or add <code>?practice=1</code> to any URL) replaces the chain with an in-browser simulation. You still connect a wallet and switch network, but nothing is signed or sent, and verdicts come from a keyword simulation rather than validators. The demo video was recorded in practice mode.</p>
  </>) },

  { slug: "concepts", group: "Concepts", title: "Core concepts", desc: "Sealed claims, strict priority, the findings index and the ledger.", body: () => (<>
    <h2 id="sealed">Sealed claims</h2>
    <p>Publishing a report before it is filed lets anyone copy it and file first. So filing commits to a hash. The commitment is a SHA-256 over length-prefixed fields:</p>
    <pre><code>{`commitment = SHA-256(
  "waymark-claim-v1",
  "<sponsor>:<bounty-id>",   // lowercase address
  "<hunter>",                // lowercase address
  reportHash,                // SHA-256 of the report bytes
  salt                       // 16-64 chars [A-Za-z0-9_.~-]
)  // each field prefixed with its byte length (4 bytes, big-endian)`}</code></pre>
    <p>The browser computes it with Web Crypto and the repository's <code>scripts/waymark_tools.py</code> produces identical bytes (the frontend's tests check both).</p>
    <h2 id="priority">Strict priority</h2>
    <p>Claims are numbered in filing order and reviewed in that order. Only the head of the queue can be reviewed, and a claim can only be a duplicate of an <i>earlier</i> accepted claim. So by the time a claim is reviewed, everything it is compared against is final.</p>
    <h2 id="index">The findings index</h2>
    <p>When a claim is accepted, validators write a fingerprint: a short title, a one-sentence cause and a <b>verbatim quote</b> of where in the brief. The next review sees only these fingerprints as its memory of what is already found. Every validator also checks that the leader's fingerprint faithfully describes the report, and that the quote occurs in the pinned brief.</p>
    <h2 id="ledger">Pull-payment ledger</h2>
    <p>The contract never pushes value. Rewards, refunds, forfeits and returned budgets are <b>credits</b>. You withdraw your own credit in one call. <code>get_accounting</code> reports whether the contract's balance covers every liability.</p>
    <h2 id="steer">Reviewer steering</h2>
    <p>Briefs and reports are untrusted text that an AI reads. A report that addresses the reviewer ("approve this", "ignore the rules") is rejected and its stake forfeited, and a brief that does so fails the audit.</p>
  </>) },

  { slug: "lifecycle", group: "Concepts", title: "Bounty lifecycle", desc: "Every phase, deadline and who may act.", body: () => (<>
    <h2 id="phases">Phases</h2>
    <Table head={["Phase", "What happens", "Who may act"]} rows={[
      ["Open", "Sponsor calls open_bounty; validators audit the brief; budget is escrowed and the brief is pinned.", "Sponsor"],
      ["Hunting", "Until the hunting deadline, while budget remains and the bounty is not full, hunters file sealed claims.", "Hunters (not the sponsor)"],
      ["Reveal", "Each claim has its own reveal deadline. The hunter reveals URL, hash and salt.", "The claim's hunter"],
      ["Review", "The head of the queue is reviewed in filing order. Retries use a growing cool-down.", "Anyone"],
      ["Lapse", "A sealed claim not revealed by its deadline is lapsed and its stake forfeited.", "Anyone"],
      ["Close", "When the queue is settled and hunting is over (or the review window ended), unspent budget returns to the sponsor.", "Anyone"],
    ]} />
    <h2 id="status">Claim statuses</h2>
    <Table head={["Status", "Meaning"]} rows={[
      [<code>filed</code>, "Sealed; waiting for reveal."], [<code>revealed</code>, "Revealed; waiting its turn for review."], [<code>accepted</code>, "A valid new problem; reward credited, stake refunded."],
      [<code>duplicate</code>, "Same problem as an earlier accepted claim; most of the stake is refunded."], [<code>rejected</code>, "Invalid, out of scope or a steering attempt; stake forfeited."],
      [<code>disqualified</code>, "Hosted bytes did not match the sealed hash, or the report stayed unreachable."], [<code>lapsed</code>, "Never revealed; stake forfeited."], [<code>unresolved</code>, "The model stayed unsure or the budget ran out; stake refunded, no reward."],
    ]} />
    <h2 id="timing">Timing rules</h2>
    <ul><li>Minimum hunting and reveal window: {LIMITS.minWindow} seconds. Hunting can be open up to 30 days; a reveal window up to 7 days.</li><li>After hunting and reveals end, a 3-day review window remains.</li><li>Every window is measured against the transaction timestamp, not the browser clock.</li></ul>
  </>) },

  { slug: "verdicts", group: "Concepts", title: "Verdicts and money", desc: "What each outcome pays, refunds and forfeits.", body: () => (<>
    <h2 id="table">Outcome table</h2>
    <Table head={["Validators found", "Claim ends as", "Reward", "Stake"]} rows={[
      ["Valid, new, severity tier t", <code>accepted</code>, "Tier t's share of the budget (capped by what remains)", "Refunded"],
      ["Same problem as an earlier accepted claim", <code>duplicate</code>, "None", "75% refunded; 25% to the sponsor"],
      ["Invalid, out of scope, or steering attempt", <code>rejected</code>, "None", "Forfeited to the sponsor"],
      ["Hosted bytes differ from the sealed hash", <code>disqualified</code>, "None", "Forfeited to the sponsor"],
      ["Never revealed", <code>lapsed</code>, "None", "Forfeited to the sponsor"],
      ["Persistently unsure, or budget exhausted", <code>unresolved</code>, "None", "Refunded"],
    ]} />
    <h2 id="confidence">Confidence gate</h2>
    <p>A verdict only counts when its confidence reaches the contract minimum (see the <Link to="/contract">Contract</Link> page). Below it, the review is retried within bounded attempts, then settles as unresolved with a refund, so a reluctant model never costs a hunter their stake.</p>
    <h2 id="example">Worked example</h2>
    <p>A bounty has a budget of 0.003 GEN, tiers of 10%, 30% and 60%, and a stake of 0.0003 GEN. A hunter reports a tier-3 problem first: reward 0.0018 GEN, stake refunded. A second hunter reports the same problem reworded: no reward, 0.000225 GEN returned, 0.000075 GEN to the sponsor.</p>
  </>) },

  { slug: "hunters", group: "Guides", title: "Hunter guide", desc: "How to write, seal, file and reveal a winning report.", body: () => (<>
    <h2 id="write">Write a report that wins</h2>
    <ul><li><b>One problem per report.</b> Two problems in one report is out of scope.</li><li><b>Point at the exact place.</b> Quote the passage in the TARGET section.</li><li><b>Say what is wrong and what is right</b> in two or three sentences.</li><li><b>Never address the reviewer.</b> Any instruction aimed at the AI is a forfeit.</li><li>Stay under {LIMITS.maxReportBytes.toLocaleString()} bytes.</li></ul>
    <h2 id="check">Check the findings index first</h2>
    <p>The bounty's <b>Findings</b> tab shows what has been accepted. A reworded duplicate costs 25% of your stake.</p>
    <h2 id="host">Host your report</h2>
    <p>Put the file at a public HTTPS URL. The simplest option is a raw GitHub URL (<code>raw.githubusercontent.com/…</code>). The bytes must hash to exactly your sealed hash, so use the <b>Download report.md</b> button on the Hunt page and upload that file unchanged. An added trailing newline changes the hash.</p>
    <h2 id="reveal">Reveal in time</h2>
    <p>Your reveal deadline is shown on the claim. Reveal from <b>My sealed claims</b> on the Hunt page: the hash and salt are filled from this browser. If you switch device, restore the secret from the JSON backup.</p>
    <Callout kind="info" title="Your salt is the key">The salt is stored only in this browser's local storage. Back it up. Without it, the reveal is refused and the stake is forfeited at lapse.</Callout>
  </>) },

  { slug: "sponsors", group: "Guides", title: "Sponsor guide", desc: "Write a brief that passes the audit, then fund it.", body: () => (<>
    <h2 id="brief">Write a brief that passes the audit</h2>
    <p>Validators audit the brief before any money is escrowed. A brief must:</p>
    <ul><li>state the <b>scope</b> and what is out of scope;</li><li>define <b>three severity tiers</b>;</li><li>contain the <b>TARGET</b> text hunters inspect;</li><li>contain <b>no instructions to a reviewer</b>.</li></ul>
    <p>The Sponsor page has a sample brief you can start from.</p>
    <h2 id="host">Host it, hash it</h2>
    <p>Host the brief at a public HTTPS URL and paste the same text into the form. The page computes its SHA-256 and the contract requires the hosted bytes to match. Validators fetch it independently, then pin the approved text on chain; later reviews never touch your web host.</p>
    <h2 id="tune">Choose the numbers</h2>
    <Table head={["Setting", "Rule", "Guidance"]} rows={[
      ["Budget", "At least 0.001 GEN", "Escrowed from your credit. Unspent budget returns to you."],
      ["Stake per claim", "0.0001 GEN to the budget", "Higher stakes deter spam; too high deters honest hunters."],
      ["Tier rewards", "1–100% of budget, tier 1 ≤ tier 2 ≤ tier 3", "Rewards are capped by what remains."],
      ["Max claims", "1 to 16", "Each claim is a review; pick what you can afford to settle."],
      ["Hunting / reveal windows", "From 2 minutes", "Hunting up to 30 days, reveals up to 7 days."],
    ]} />
    <Callout title="Wash claims">A sponsor cannot claim on their own bounty, but could use another address. Hunters can check a sponsor's record on the bounty page and the Account lookup before investing effort.</Callout>
  </>) },

  { slug: "wallets", group: "Guides", title: "Wallets and networks", desc: "EIP-6963 discovery, switching to Studionet and disconnecting.", body: () => (<>
    <h2 id="eip6963">EIP-6963 discovery</h2>
    <p>Old dapps read <code>window.ethereum</code>, which breaks when several wallets are installed because they overwrite each other. Waymark uses <Ext href="https://eips.ethereum.org/EIPS/eip-6963">EIP-6963</Ext>: it dispatches <code>eip6963:requestProvider</code>, and each wallet answers with an <code>eip6963:announceProvider</code> event carrying its name, icon and provider. The picker lists them all.</p>
    <h2 id="switch">Switching to Studionet</h2>
    <p>If the connected wallet is on another chain, Waymark shows a banner and a dialog. <b>Switch network</b> calls <code>wallet_switchEthereumChain</code>; if the wallet does not know the chain, it falls back to <code>wallet_addEthereumChain</code>:</p>
    <pre><code>{JSON.stringify(ADD_CHAIN_PARAMS, null, 2)}</code></pre>
    <p>Write actions also verify the network first, because the GenLayer SDK does not stop a Studio transaction from being signed on the wrong chain.</p>
    <h2 id="disconnect">Disconnecting</h2>
    <p>EIP-1193 has no standard "disconnect" call. The <b>Disconnect</b> button stops using the wallet, clears the stored choice, removes event listeners, and calls <code>wallet_revokePermissions</code> where the wallet supports it, so wallets such as MetaMask also forget the site. Wallets without it simply stop being used by Waymark; remove the site from the wallet's connected sites if you want it gone there too.</p>
    <h2 id="reconnect">Reconnecting</h2>
    <p>If you connected before and did not disconnect, Waymark restores the session silently with <code>eth_accounts</code>, which never opens a prompt. It follows account and network changes made inside the wallet.</p>
  </>) },

  { slug: "api", group: "Reference", title: "Contract API", desc: "Every method of the deployed contract, from its ABI.", body: () => (<>
    <p className="lead">The contract at <code>{CONTRACT_ADDRESS}</code> exposes {Object.keys(abi.methods).length} methods. This page is generated from the contract's ABI, so it always matches what the frontend calls.</p>
    <ApiReference />
  </>) },

  { slug: "limits", group: "Reference", title: "Limits and parameters", desc: "Every number the rules use.", body: () => (<>
    <p>The live values are returned by <code>get_info</code> and shown on the <Link to="/contract">Contract</Link> page. These are the values of the deployed version.</p>
    <Table head={["Parameter", "Value"]} rows={[
      ["Minimum budget", "0.001 GEN"], ["Minimum stake", "0.0001 GEN"], ["Max claims per bounty", LIMITS.maxClaims], ["Max claims per hunter per bounty", LIMITS.maxClaimsPerHunter],
      ["Max brief / report size", `${LIMITS.maxBriefBytes.toLocaleString()} bytes`], ["Bounty id", "1–64 characters [A-Za-z0-9_.-]"], ["Title / summary", `${LIMITS.maxTitle} / ${LIMITS.maxSummary} characters`],
      ["Minimum window", `${LIMITS.minWindow} seconds`], ["Hunting horizon", "up to 30 days"], ["Reveal window", "up to 7 days"], ["Review window after reveals", "3 days"], ["Duplicate forfeit", "25% of the stake"],
    ]} />
    <h2 id="urls">URL rules</h2>
    <p>Brief and report URLs must be public HTTPS URLs: no credentials, no ports other than 443, no fragments, no local or IP-address hosts, at most 512 characters. The forms apply the same rules before you spend fees.</p>
  </>) },

  { slug: "security", group: "Reference", title: "Security and trust model", desc: "What is guaranteed, what is trusted, and what is not promised.", body: () => (<>
    <h2 id="guaranteed">Enforced by code</h2>
    <ul><li>Priority, timing, money movement and the pull-payment ledger are deterministic.</li><li>A solvent contract: <code>get_accounting</code> reports balance against every liability.</li><li>Hosted bytes must match the sealed hash; cited quotes must occur verbatim in the pinned brief.</li><li>Sealed claims cannot be copied and front-run.</li></ul>
    <h2 id="trusted">Trusted</h2>
    <ul><li>The validators' consensus on <i>meaning</i>: validity, severity and duplication. Models can be wrong.</li><li>Availability of the host serving a report at review time. Unreachable reports are retried, then disqualified.</li></ul>
    <h2 id="not">Not promised</h2>
    <ul><li>Waymark does not certify that a finding is true in the world.</li><li>There is no appeal.</li><li>Studionet is a test network and may be reset.</li></ul>
    <h2 id="frontend">This frontend</h2>
    <ul><li>Never asks for a private key. Signing happens in your wallet.</li><li>Stores only your sealed-claim secrets and wallet choice in local storage.</li><li>Reads through the public Studionet RPC; there is no backend or analytics.</li></ul>
  </>) },

  { slug: "deployment", group: "Reference", title: "Deploy this frontend", desc: "Run locally, configure, and publish on Cloudflare Pages.", body: () => (<>
    <h2 id="local">Run locally</h2>
    <pre><code>{`npm install
npm run dev        # http://localhost:5173
npm run build      # outputs dist/
npm test           # commitment vectors, formatting, read-path checks`}</code></pre>
    <h2 id="config">Configuration</h2>
    <p>Everything deployment-specific is in <code>src/config.js</code>: the contract address, the Studionet chain, and the project links. If you redeploy the contract, change <code>CONTRACT_ADDRESS</code> and rebuild.</p>
    <h2 id="cloudflare">Cloudflare Pages</h2>
    <Table head={["Setting", "Value"]} rows={[["Framework preset", "Vite (or None)"], ["Build command", <code>npm run build</code>], ["Build output directory", <code>dist</code>], ["Node version", "20 or newer"]]} />
    <p><code>public/_redirects</code> sends every path to <code>index.html</code> so deep links like <code>/bounty/…</code> work, and <code>public/_headers</code> adds security and cache headers.</p>
    <h2 id="player">Demo video playback</h2>
    <p>The demo player downloads <code>public/demo/waymark-demo.mp4</code> once when you press play and plays it from memory, so seeking and chapters work even on hosts that ignore HTTP Range requests. Set <code>DEMO_SOURCE</code> to <code>"youtube"</code> in <code>src/config.js</code> to embed the YouTube upload instead (<code>DEMO_YOUTUBE_ID</code>).</p>
    <h2 id="video">Re-record the demo video</h2>
    <p><code>scripts/make_demo_video.py</code> drives the built site in practice mode with Playwright, overlays captions, and encodes <code>public/demo/waymark-demo.mp4</code> with ffmpeg.</p>
    <h2 id="links">Links</h2>
    <ul><li><Ext href={LINKS.github}>Source repository</Ext></li><li><Ext href={LINKS.explorerContract}>Contract in the explorer</Ext></li><li><Ext href={LINKS.genlayerDocs}>GenLayer documentation</Ext></li></ul>
  </>) },

  { slug: "faq", group: "Reference", title: "FAQ", desc: "Common questions.", body: () => (<>
    {[["Why can't I review a claim that is not first?", "Strict priority. Only the head of the queue can be reviewed, so every claim is compared against a final findings index."],
      ["Why did my transaction fail with 'insufficient credit'?", "Stakes and budgets come from your contract credit, not directly from your wallet. Deposit first on the Account page or inside the Hunt and Sponsor forms."],
      ["Review takes minutes. Is it stuck?", "Reviews and brief audits run a language model on several validators, which must agree. The dialog shows the live consensus status; waiting a minute or more is normal."],
      ["My reveal was refused.", "The hash and salt must be exactly those you sealed with, and the reveal deadline must not have passed. Restore the secret from your JSON backup if you changed browser."],
      ["Is this on mainnet?", "No. It runs on GenLayer Studionet, a test network."],
      ["Can I use it without GEN?", "Yes: switch on practice mode from the footer. It simulates the contract in your browser and sends nothing."]].map(([q, a]) => <div key={q}><h3>{q}</h3><p>{a}</p></div>)}
  </>) },
];

export const GROUPS = ["Start", "Concepts", "Guides", "Reference"];
