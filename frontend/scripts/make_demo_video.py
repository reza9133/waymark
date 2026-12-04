#!/usr/bin/env python3
"""Record the Waymark demo video.

Drives the production build in *practice mode* with Playwright, using a mock EIP-6963 wallet, overlays
captions and a visible cursor, then encodes public/demo/waymark-demo.mp4 with ffmpeg.

    npm run build && python3 scripts/make_demo_video.py          # full-speed recording
    FAST=1 python3 scripts/make_demo_video.py                    # quick dry run (no video written)

Requires: playwright (python), chromium, ffmpeg.
"""
import json, os, pathlib, shutil, subprocess, sys, time, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "demo"
TMP = ROOT / "scripts" / ".video-tmp"
PORT = 4173
URL = f"http://127.0.0.1:{PORT}"
FAST = os.environ.get("FAST") == "1"
K = 0.12 if FAST else 0.9            # time scale for pauses and typing
GITHUB, TWITTER = "github.com/reza9133/waymark", "x.com/amirhp771"

REPORT = ("# Entry 3 contradicts itself about the fog horn\n\n"
          "Entry 3 says the horn sounds every 30 seconds in fog and also that the horn must never sound in fog. "
          "Both statements cannot hold, and a keeper following the second one could leave ships without a warning "
          "in fog, which is dangerous.\n")
REPORT_URL = "https://raw.githubusercontent.com/demo-hunter/reports/main/almanac-02-entry3.md"

WALLET_JS = r"""
(() => {
  const ADDR = '0x9b2e4f7a1c3d58e6f0a2b4c6d8e1f3a5b7c9d0e1';
  const st = { chainId: '0x1', accounts: [], added: false, l: {} };
  const delay = (ms) => new Promise(r => setTimeout(r, ms));
  const emit = (e, d) => (st.l[e] || []).forEach(f => f(d));
  const provider = {
    async request({ method, params }) {
      switch (method) {
        case 'eth_chainId': return st.chainId;
        case 'eth_accounts': return st.accounts;
        case 'eth_requestAccounts': await delay(700); st.accounts = [ADDR]; emit('accountsChanged', st.accounts); return st.accounts;
        case 'wallet_switchEthereumChain': await delay(700);
          if (!st.added) { const e = new Error('Unrecognized chain ID. Try adding the chain first.'); e.code = 4902; throw e; }
          st.chainId = params[0].chainId.toLowerCase(); emit('chainChanged', st.chainId); return null;
        case 'wallet_addEthereumChain': await delay(1000); st.added = true; st.chainId = params[0].chainId.toLowerCase(); emit('chainChanged', st.chainId); return null;
        case 'wallet_revokePermissions': await delay(300); st.accounts = []; emit('accountsChanged', []); return null;
        default: { const e = new Error('Demo wallet does not support ' + method); e.code = -32601; throw e; }
      }
    },
    on(e, f) { (st.l[e] ||= []).push(f); },
    removeListener(e, f) { st.l[e] = (st.l[e] || []).filter(x => x !== f); },
  };
  const icon = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#6b4eff"/><path d="M14 24h36v22a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4z" fill="#fff"/><path d="M14 24l8-8h22l6 8" fill="#cfc6ff"/><circle cx="42" cy="37" r="4" fill="#6b4eff"/></svg>');
  const info = { uuid: '2d0b7f64-2b8d-4d54-8f3e-demo-wallet', name: 'Demo Wallet', icon, rdns: 'app.waymark.demo-wallet' };
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
  window.addEventListener('eip6963:requestProvider', announce);
  announce();
})();
"""

OVERLAY_JS = r"""
(() => {
  const MARK = `<svg width="92" height="92" viewBox="0 0 64 64"><defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1f2f6e"/><stop offset="1" stop-color="#0a102b"/></linearGradient><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4cd70"/><stop offset="1" stop-color="#b0791c"/></linearGradient></defs><rect x="2" y="2" width="60" height="60" rx="15" fill="url(#a)"/><rect x="3" y="3" width="58" height="58" rx="14" fill="none" stroke="#d9a441" stroke-opacity=".6" stroke-width="1.4"/><path d="M12.5 27.5 22.5 49 32 32 41.5 49 51.5 27.5" fill="none" stroke="#fff" stroke-width="4.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M32 32V12.5" stroke="url(#g)" stroke-width="3.2" stroke-linecap="round"/><path d="M32 12.5 45 17.2 32 22Z" fill="url(#g)"/><circle cx="32" cy="32" r="4.4" fill="url(#g)" stroke="#fff" stroke-width="2.2"/></svg>`;
  const css = `
  .dv-card{position:fixed;inset:0;z-index:2147483646;background:radial-gradient(900px 500px at 80% 0%,rgba(217,164,65,.25),transparent 60%),#101a3d;color:#fff;display:grid;place-items:center;text-align:center;font-family:Inter,system-ui,sans-serif;transition:opacity .7s;opacity:1}
  .dv-card.off{opacity:0;pointer-events:none}
  .dv-card h1{font:600 52px/1.15 Lora,Georgia,serif;margin:22px 0 10px;color:#fff;letter-spacing:-.02em}
  .dv-card p{font-size:20px;color:#b9c2e6;margin:0 0 6px}
  .dv-card .tag{display:inline-block;margin-top:22px;padding:6px 14px;border-radius:99px;border:1px solid rgba(217,164,65,.6);color:#f0c567;font-size:14px;letter-spacing:.06em}
  .dv-card img{height:26px;margin-top:30px;opacity:.9}
  .dv-cap{pointer-events:none;position:fixed;left:50%;bottom:34px;transform:translateX(-50%) translateY(14px);z-index:2147483645;max-width:900px;background:rgba(16,26,61,.94);color:#fff;border-radius:16px;padding:14px 24px;box-shadow:0 18px 40px rgba(8,12,35,.4);font-family:Inter,system-ui,sans-serif;opacity:0;transition:opacity .35s,transform .35s;text-align:center;border:1px solid rgba(217,164,65,.45)}
  .dv-cap.on{opacity:1;transform:translateX(-50%)}
  .dv-cap b{display:block;font-size:19px;font-weight:600}.dv-cap span{display:block;font-size:14.5px;color:#c9d0ec;margin-top:3px}
  .dv-tag{position:fixed;bottom:16px;left:16px;pointer-events:none;z-index:2147483644;background:#fbf1da;color:#6e4a0b;border:1px solid #ecd9aa;border-radius:99px;padding:5px 12px;font:600 12px Inter,sans-serif;letter-spacing:.03em;opacity:.95}
  .dv-cur{position:fixed;z-index:2147483647;width:22px;height:22px;pointer-events:none;left:-40px;top:-40px;transition:transform .08s}
  .dv-cur svg{filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}
  .dv-rip{position:fixed;z-index:2147483646;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;border:3px solid #110fff;pointer-events:none;animation:dvr .6s ease-out forwards}
  @keyframes dvr{to{transform:scale(4.5);opacity:0}}`;
  const boot = () => {
    const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s);
    const card = document.createElement('div'); card.className = 'dv-card'; card.id = 'dv-card';
    card.innerHTML = `${MARK}<h1>Waymark</h1><p>First-finder bounties on GenLayer</p><p style="font-size:17px">Product demo</p><div class="tag">Practice mode · simulated chain · no real transactions</div>`;
    document.body.appendChild(card);
    const cap = document.createElement('div'); cap.className = 'dv-cap'; cap.id = 'dv-cap'; document.body.appendChild(cap);
    const tag = document.createElement('div'); tag.className = 'dv-tag'; tag.textContent = 'Demo recording · practice mode'; document.body.appendChild(tag);
    const cur = document.createElement('div'); cur.className = 'dv-cur'; cur.id = 'dv-cur';
    cur.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M3 2l7.5 19 2.6-7.9L21 10.5z" fill="#111a36" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.body.appendChild(cur);
    window.addEventListener('mousemove', e => { cur.style.left = e.clientX - 3 + 'px'; cur.style.top = e.clientY - 2 + 'px'; }, true);
    window.addEventListener('mousedown', e => { const r = document.createElement('div'); r.className = 'dv-rip'; r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; document.body.appendChild(r); setTimeout(() => r.remove(), 700); }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  window.__cap = (t, s) => { const c = document.getElementById('dv-cap'); if (!c) return; if (!t) { c.classList.remove('on'); return; } c.innerHTML = `<b>${t}</b>${s ? `<span>${s}</span>` : ''}`; c.classList.add('on'); };
  window.__hideCard = () => document.getElementById('dv-card')?.classList.add('off');
  window.__endCard = (html) => { const c = document.getElementById('dv-card'); c.innerHTML = html; c.classList.remove('off'); };
  window.__scroll = (y, ms) => new Promise(res => { const y0 = scrollY, t0 = performance.now(); const f = t => { const p = Math.min(1, (t - t0) / ms), e = p < .5 ? 2*p*p : 1 - Math.pow(-2*p + 2, 2) / 2; scrollTo(0, y0 + (y - y0) * e); p < 1 ? requestAnimationFrame(f) : res(); }; requestAnimationFrame(f); });
})();
"""

END_HTML = f"""<div><svg width="92" height="92" viewBox="0 0 64 64"><defs><linearGradient id="a2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1f2f6e"/><stop offset="1" stop-color="#0a102b"/></linearGradient><linearGradient id="g2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4cd70"/><stop offset="1" stop-color="#b0791c"/></linearGradient></defs><rect x="2" y="2" width="60" height="60" rx="15" fill="url(#a2)"/><rect x="3" y="3" width="58" height="58" rx="14" fill="none" stroke="#d9a441" stroke-opacity=".6" stroke-width="1.4"/><path d="M12.5 27.5 22.5 49 32 32 41.5 49 51.5 27.5" fill="none" stroke="#fff" stroke-width="4.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M32 32V12.5" stroke="url(#g2)" stroke-width="3.2" stroke-linecap="round"/><path d="M32 12.5 45 17.2 32 22Z" fill="url(#g2)"/><circle cx="32" cy="32" r="4.4" fill="url(#g2)" stroke="#fff" stroke-width="2.2"/></svg>
<h1>Mark the trail. Get paid for being first.</h1><p>{GITHUB} · {TWITTER}</p><p style="font-size:16px">Contract 0xA2C4…96b7 on GenLayer Studionet</p><img src="/brand/genlayer-logo-white.svg" alt="GenLayer"/></div>"""


def wait_server():
    for _ in range(60):
        try:
            urllib.request.urlopen(URL, timeout=1); return
        except Exception:
            time.sleep(0.5)
    raise SystemExit("preview server did not start")


def main():
    from playwright.sync_api import sync_playwright
    if not (ROOT / "dist" / "index.html").exists():
        raise SystemExit("Run `npm run build` first.")
    shutil.rmtree(TMP, ignore_errors=True); TMP.mkdir(parents=True)
    server = subprocess.Popen(["npx", "vite", "preview", "--port", str(PORT), "--strictPort", "--host", "127.0.0.1"], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    chapters = []
    try:
        wait_server()
        with sync_playwright() as p:
            browser = p.chromium.launch(args=["--force-device-scale-factor=1", "--hide-scrollbars"])
            ctx = browser.new_context(viewport={"width": 1280, "height": 720}, device_scale_factor=1,
                                      **({} if FAST else {"record_video_dir": str(TMP), "record_video_size": {"width": 1280, "height": 720}}))
            ctx.add_init_script("window.__WAYMARK_SIM_SPEED = 0.6;")
            ctx.add_init_script(WALLET_JS)
            ctx.add_init_script(OVERLAY_JS)
            page = ctx.new_page()
            t0 = time.time()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: m.type == "error" and errors.append(m.text))

            def pause(s): time.sleep(s * K)
            def cap(t=None, s=None): page.evaluate("([t,s]) => window.__cap(t,s)", [t, s])
            def mark(title, desc): chapters.append([max(0, round(time.time() - t0 - 0.5)), title, desc])
            def move(loc):
                loc.scroll_into_view_if_needed(); pause(0.25)
                b = loc.bounding_box(); x, y = b["x"] + b["width"] / 2, b["y"] + b["height"] / 2
                page.mouse.move(x, y, steps=max(6, int(28 * K * 3)))
            def click(loc, after=0.5):
                move(loc); pause(0.25); page.mouse.down(); page.mouse.up(); pause(after)
            def typ(loc, text, d=14):
                click(loc, 0.2); loc.press_sequentially(text, delay=int(d * K))
            def smooth(y, ms=1800): page.evaluate("([y,ms]) => window.__scroll(y,ms)", [y, int(ms * K)])
            def settle_tx(hold=1.3):
                page.wait_for_selector("[data-testid=tx-close]", timeout=60000); pause(hold)
                click(page.locator("[data-testid=tx-close]"), 0.7)

            # ---- 0. intro
            page.goto(URL + "/?practice=1"); page.wait_for_selector(".hero"); pause(3.0)
            page.evaluate("window.__hideCard()"); pause(0.9)

            mark("Introduction", "What Waymark is and the problem it solves.")
            cap("Waymark: first-finder bounties on GenLayer", "The first hunter to report a real problem is paid. The same finding, reworded, is not.")
            pause(4.5); smooth(620, 2200); pause(1.8)
            cap("Four guarantees code owns, and one thing the AI decides", "Priority, money, time and quotes are deterministic. Meaning is judged by validator consensus.")
            smooth(1900, 2600); pause(2.2); smooth(0, 1500); pause(0.6); cap()

            # ---- 1. wallet + network
            mark("Connect a wallet", "EIP-6963 discovery lists every installed wallet.")
            cap("Connect a wallet (EIP-6963)", "Every installed wallet announces itself, so you choose exactly which one signs.")
            click(page.locator(".wallet-slot [data-testid=connect]"), 1.2)
            pause(1.6)
            mark("Switch to GenLayer Studionet", "A wrong-network wallet gets a clear prompt and a one-click switch.")
            click(page.locator("[data-testid='wallet-app.waymark.demo-wallet']"), 0.4)
            page.wait_for_selector("[data-testid=switch-network]"); cap("Wrong network? Waymark tells you", "The wallet is on Ethereum Mainnet; the app needs GenLayer Studionet (chain 61999).")
            pause(3.2)
            click(page.locator("[data-testid=switch-network]"), 0.5)
            page.wait_for_selector("[data-testid=switch-network]", state="detached", timeout=15000)
            cap("Switched to GenLayer Studionet", "The wallet added the network on first use. A banner appears whenever you are on the wrong chain."); pause(2.6); cap()

            # ---- 2. read a bounty
            mark("Read a bounty", "Brief, claims queue in filing order, and the findings index.")
            click(page.locator("nav.nav >> text=Bounties"), 0.8); page.wait_for_selector("[data-testid=bounty-list]")
            cap("Browse bounties", "Each one passed a validator audit of its brief before any GEN was escrowed."); pause(3.0)
            click(page.get_by_role("link", name="Harbor Ferry Handbook errata").first, 1.0); page.wait_for_selector("[data-testid=tab-brief]")
            cap("A bounty: budget, tiers and schedule", "Rewards are fixed shares of the budget by severity tier."); pause(3.4)
            click(page.locator("[data-testid=tab-brief]"), 0.8); cap("The pinned brief", "Reviews compare reports to this exact text, never to the sponsor's web host."); pause(3.4)
            click(page.locator("[data-testid=tab-claims]"), 0.8); cap("Claims are reviewed in strict filing order", "Accepted, duplicate and rejected claims, each with the validators' reasoning."); pause(2.0); smooth(520, 2000); pause(2.4)
            click(page.locator("[data-testid=tab-findings]"), 0.8); cap("The findings index", "What has already been found. New reports are compared against it, so read it before you file."); pause(3.8)

            # ---- 3. hunt
            mark("Write and seal a report", "The report hash and a salted commitment are computed in your browser.")
            click(page.locator("nav.nav >> text=Bounties"), 0.8)
            click(page.get_by_role("link", name="Lighthouse Keeper's Almanac errata").first, 1.0); page.wait_for_selector("[data-testid=file-claim-link]")
            cap("A fresh bounty with no findings yet", "Anything real you report first wins its tier."); pause(2.6)
            click(page.locator("[data-testid=file-claim-link]"), 1.0); page.wait_for_selector("[data-testid=report-text]:not([disabled])")
            cap("Write one report", "One problem per report, pointed at the exact place. Never address the reviewer."); pause(1.2)
            typ(page.locator("[data-testid=report-text]"), REPORT, d=11); pause(1.0)
            page.wait_for_selector("[data-testid=report-hash]"); cap("Hashed in your browser", "SHA-256 of these exact bytes. Your report stays private until you reveal it."); pause(3.0)
            click(page.locator("[data-testid=seal]"), 0.8); page.wait_for_selector("[data-testid=commitment]")
            cap("Sealed with a private salt", "The commitment hides your report and locks your place in the queue. The salt is saved on this device."); pause(4.0)

            mark("Stake and file", "Deposit credit, then file. The order of filing is the priority number.")
            cap("Stake and file", "Filing locks a stake from your contract credit. Deposit first."); pause(1.8)
            click(page.locator("[data-testid=deposit]"), 0.4); cap("Transactions show every stage", "Fee estimate, wallet signature, submission, then validator consensus."); settle_tx(1.4)
            click(page.locator("[data-testid=file-claim]"), 0.4); cap("File the sealed claim", "Only the commitment goes on-chain."); settle_tx(1.4)
            page.wait_for_selector("[data-testid=filed]"); cap("Claim filed", "Filing order is review order. Now host the report and reveal it."); pause(3.2)

            mark("Reveal", "Host the report and reveal URL, hash and salt against the commitment.")
            smooth(page.evaluate("document.querySelector('[data-testid=my-claims]').getBoundingClientRect().top + scrollY - 120"), 1800); pause(0.6)
            click(page.locator("[data-testid=open-reveal]"), 0.8)
            cap("Reveal before the deadline", "Hash and salt come from this device's vault. Enter where the report is hosted."); pause(2.4)
            typ(page.locator("[data-testid=reveal-url]"), REPORT_URL, d=9); pause(0.8)
            click(page.locator("[data-testid=reveal-submit]"), 0.4); cap("The contract recomputes the commitment", "A mismatch is refused. A match makes the claim reviewable."); settle_tx(1.4)

            # ---- 4. review
            mark("AI review", "Validators judge the head of the queue and the contract pays out.")
            click(page.get_by_role("link", name="Open bounty").first, 1.0); page.wait_for_selector("[data-testid=tab-claims]")
            click(page.locator("[data-testid=tab-claims]"), 0.8); page.wait_for_selector("[data-testid=review-0]")
            cap("Anyone can trigger the review", "Your claim is at the head of the queue, so validators can judge it now."); pause(3.2)
            click(page.locator("[data-testid=review-0]"), 0.4)
            cap("Validators run the AI step and must agree", "They fetch the report, check its hash and compare it with the brief and the findings index."); settle_tx(2.2)
            page.wait_for_function("document.body.innerText.includes('Accepted')", timeout=15000); pause(0.6)
            cap("Accepted: a valid, new, tier-3 problem", "Reward credited, stake refunded, and the finding recorded in the index."); pause(4.0)
            click(page.locator("[data-testid=tab-findings]"), 0.8); cap("The findings index now includes your finding", "The next hunter is compared against it."); pause(3.4)

            # ---- 5. withdraw
            mark("Withdraw and disconnect", "Pull your credit, then disconnect the wallet.")
            click(page.locator("nav.nav >> text=Account"), 0.8); page.wait_for_selector("[data-testid=avail-credit]")
            cap("Pull-payment ledger", "Rewards and refunds become credit. You withdraw your own credit in one transaction."); pause(3.2)
            click(page.locator("[data-testid=withdraw]"), 0.4); settle_tx(1.4)
            cap("Withdrawn", "Credit is back to zero and the standing counters are updated."); pause(3.0)

            # ---- 6. sponsor + docs
            click(page.locator("nav.nav >> text=Sponsor"), 0.8)
            cap("Sponsors escrow a budget and publish a brief", "Validators audit the brief before any money is locked. Inputs are checked against the contract's rules."); pause(2.0)
            click(page.get_by_text("Insert sample brief"), 0.6); smooth(380, 1600); pause(2.2)
            cap(); click(page.locator("nav.nav >> text=Docs"), 0.8)
            cap("Full documentation", "Concepts, guides, limits, security model and an API reference generated from the contract ABI."); pause(3.0)
            click(page.locator(".docnav >> text=Contract API"), 0.8); smooth(700, 2400); pause(2.2); cap()

            # ---- 7. disconnect
            click(page.locator(".wallet-slot [data-testid=wallet-menu]"), 0.8)
            cap("Disconnect works", "It removes the session, the listeners and, where supported, revokes the site's permission."); pause(2.2)
            click(page.locator("[data-testid=disconnect]"), 0.8); pause(2.6)
            cap(); page.evaluate("([h]) => window.__endCard(h)", [END_HTML]); pause(5.0)

            page.screenshot(path=str(TMP / "last.png"))
            real_errors = [e for e in errors if "favicon" not in e.lower() and "Failed to load resource" not in e]
            ctx.close(); browser.close()
            video = page.video.path() if not FAST else None
            if real_errors: print("Page errors:", real_errors[:5])
        if FAST:
            print("FAST dry run OK; chapters:", chapters); return
        OUT.mkdir(parents=True, exist_ok=True)
        mp4 = OUT / "waymark-demo.mp4"
        subprocess.check_call(["ffmpeg", "-y", "-loglevel", "error", "-i", str(video), "-c:v", "libx264", "-preset", "slow", "-crf", "23", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", str(mp4)])
        subprocess.check_call(["ffmpeg", "-y", "-loglevel", "error", "-ss", "6.5", "-i", str(mp4), "-frames:v", "1", "-q:v", "3", str(OUT / "waymark-demo-poster.jpg")])
        (OUT / "waymark-demo-chapters.json").write_text(json.dumps(chapters, indent=1))
        dur = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(mp4)]).decode().strip())
        print(f"Wrote {mp4} ({mp4.stat().st_size/1e6:.1f} MB, {dur:.0f}s); chapters:", chapters)
    except Exception:
        try: page.screenshot(path=str(TMP / "fail.png"))
        except Exception: pass
        raise
    finally:
        server.terminate()


if __name__ == "__main__":
    main()
