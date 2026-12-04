// EIP-6963 multi-wallet discovery. No window.ethereum guessing: every wallet that announces itself
// shows up in the picker, and the provider the user chose is the one that signs.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ADD_CHAIN_PARAMS, CHAIN } from "../config.js";
import { useApp } from "../lib/app.jsx";

const WalletCtx = createContext(null);
export const useWallet = () => useContext(WalletCtx);
const STORE = "waymark.wallet.rdns";

const hexToInt = (h) => parseInt(String(h), 16);
const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

export function WalletProvider({ children }) {
  const { toast } = useApp();
  const [providers, setProviders] = useState([]);
  const [active, setActive] = useState(null);        // EIP6963ProviderDetail
  const [account, setAccount] = useState(null);
  const [chainId, setChainId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState("");
  const detach = useRef(() => {});
  const autoTried = useRef(false);

  // ---- discovery (EIP-6963)
  const request = useCallback(() => window.dispatchEvent(new Event("eip6963:requestProvider")), []);
  useEffect(() => {
    const onAnnounce = (ev) => {
      const d = ev.detail;
      if (!d?.info?.uuid || !d?.provider?.request) return;
      setProviders((all) => (all.some((x) => x.info.uuid === d.info.uuid) ? all : [...all, d]));
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    request();
    return () => window.removeEventListener("eip6963:announceProvider", onAnnounce);
  }, [request]);

  // ---- bind a provider's events to our state
  const attach = useCallback((detail) => {
    detach.current();
    const p = detail.provider;
    const onAccounts = (accts) => {
      if (!accts?.length) { setAccount(null); setActive(null); try { localStorage.removeItem(STORE); } catch { /* */ } }
      else setAccount(accts[0]);
    };
    const onChain = (id) => setChainId(hexToInt(id));
    const onDisc = () => { setAccount(null); setActive(null); };
    p.on?.("accountsChanged", onAccounts);
    p.on?.("chainChanged", onChain);
    p.on?.("disconnect", onDisc);
    detach.current = () => {
      p.removeListener?.("accountsChanged", onAccounts);
      p.removeListener?.("chainChanged", onChain);
      p.removeListener?.("disconnect", onDisc);
    };
  }, []);

  useEffect(() => () => detach.current(), []);

  const adopt = useCallback(async (detail, accounts) => {
    attach(detail);
    setActive(detail);
    setAccount(accounts[0]);
    try { setChainId(hexToInt(await detail.provider.request({ method: "eth_chainId" }))); } catch { setChainId(null); }
    try { localStorage.setItem(STORE, detail.info.rdns || detail.info.name); } catch { /* */ }
  }, [attach]);

  // ---- silent reconnect for a wallet the user connected before (eth_accounts never prompts)
  useEffect(() => {
    if (autoTried.current || active) return;
    let saved; try { saved = localStorage.getItem(STORE); } catch { /* */ }
    if (!saved) { autoTried.current = true; return; }
    const d = providers.find((x) => (x.info.rdns || x.info.name) === saved);
    if (!d) return;
    autoTried.current = true;
    d.provider.request({ method: "eth_accounts" }).then((a) => { if (a?.length) adopt(d, a); }).catch(() => {});
  }, [providers, active, adopt]);

  // ---- connect / disconnect
  const connect = useCallback(async (detail) => {
    setBusy(true);
    try {
      const accounts = await detail.provider.request({ method: "eth_requestAccounts" });
      if (!accounts?.length) throw new Error("The wallet returned no accounts.");
      await adopt(detail, accounts);
      setPickerOpen(false);
      const id = hexToInt(await detail.provider.request({ method: "eth_chainId" }));
      if (id !== CHAIN.id) setSwitchOpen(true);
      else toast({ kind: "ok", text: `Connected with ${detail.info.name}.` });
    } catch (e) {
      toast({ kind: "bad", text: e?.code === 4001 ? "Connection request was rejected in the wallet." : (e?.message || "Could not connect.") });
    } finally { setBusy(false); }
  }, [adopt, toast]);

  const disconnect = useCallback(async () => {
    const d = active;
    detach.current();
    detach.current = () => {};
    setAccount(null); setActive(null); setChainId(null); setSwitchOpen(false);
    try { localStorage.removeItem(STORE); } catch { /* */ }
    // EIP-1193 has no standard "disconnect". Wallets that implement EIP-2255 let a site revoke its own
    // permission, which makes the wallet forget this site too. Others simply stop being used by us.
    let revoked = false;
    if (d) {
      try { await timeout(d.provider.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }), 2500); revoked = true; } catch { /* unsupported */ }
    }
    toast({ kind: "info", text: revoked ? "Wallet disconnected and site access revoked." : "Wallet disconnected from Waymark." });
  }, [active, toast]);

  // ---- network switching (wallet_switchEthereumChain, falling back to wallet_addEthereumChain)
  const switchNetwork = useCallback(async () => {
    if (!active) { setPickerOpen(true); return false; }
    const p = active.provider;
    setSwitching(true); setSwitchError("");
    try {
      try {
        await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: ADD_CHAIN_PARAMS.chainId }] });
      } catch (e) {
        const unknown = e?.code === 4902 || /unrecognized chain|not been added|unknown chain/i.test(e?.message || "");
        if (!unknown) throw e;
        await p.request({ method: "wallet_addEthereumChain", params: [ADD_CHAIN_PARAMS] });
      }
      const id = hexToInt(await p.request({ method: "eth_chainId" }));
      setChainId(id);
      if (id === CHAIN.id) { setSwitchOpen(false); toast({ kind: "ok", text: `Switched to ${CHAIN.name}.` }); return true; }
      setSwitchError("The wallet is still on another network.");
      return false;
    } catch (e) {
      setSwitchError(e?.code === 4001 ? "You rejected the network switch." : e?.code === -32002 ? "A request is already pending in your wallet. Open it to continue." : (e?.message || "Could not switch network."));
      return false;
    } finally { setSwitching(false); }
  }, [active, toast]);

  const ensureReady = useCallback(async () => {
    if (!account || !active) { setPickerOpen(true); throw new Error("Connect a wallet to continue."); }
    if (chainId !== CHAIN.id) {
      setSwitchOpen(true);
      const ok = await switchNetwork();
      if (!ok) throw new Error(`Switch your wallet to ${CHAIN.name} to continue.`);
    }
    return { address: account, provider: active.provider };
  }, [account, active, chainId, switchNetwork]);

  const value = useMemo(() => ({
    providers, active, account, chainId, busy, request,
    connected: !!account, onStudionet: chainId === CHAIN.id,
    pickerOpen, openPicker: () => { request(); setPickerOpen(true); }, closePicker: () => setPickerOpen(false),
    switchOpen, openSwitch: () => setSwitchOpen(true), closeSwitch: () => { setSwitchOpen(false); setSwitchError(""); },
    switching, switchError, connect, disconnect, switchNetwork, ensureReady,
  }), [providers, active, account, chainId, busy, request, pickerOpen, switchOpen, switching, switchError, connect, disconnect, switchNetwork, ensureReady]);

  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}
