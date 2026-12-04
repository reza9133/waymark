// Single source of truth for everything deployment-specific.
export const CONTRACT_ADDRESS = "0xA2C4A31C03CB6a497D0c0EE369BC6a27193596b7";

export const LINKS = {
  github: "https://github.com/reza9133/waymark",
  twitter: "https://x.com/amirhp771",
  explorerBase: "https://explorer-studio.genlayer.com",
  explorerContract: `https://explorer-studio.genlayer.com/address/${CONTRACT_ADDRESS}`,
  genlayer: "https://www.genlayer.com",
  genlayerDocs: "https://docs.genlayer.com",
};

export const explorerTx = (hash) => `${LINKS.explorerBase}/tx/${hash}`;
export const explorerAddress = (addr) => `${LINKS.explorerBase}/address/${addr}`;

// GenLayer Studionet (chain id 61999 = 0xF22F). Same values genlayer-js ships for `studionet`.
export const CHAIN = {
  id: 61999,
  hexId: "0xf22f",
  name: "GenLayer Studionet",
  rpcUrl: "https://studio.genlayer.com/api",
  currency: { name: "GEN Token", symbol: "GEN", decimals: 18 },
};

// What the wallet needs for wallet_addEthereumChain.
export const ADD_CHAIN_PARAMS = {
  chainId: "0xF22F",
  chainName: "GenLayer Studio Network",
  nativeCurrency: CHAIN.currency,
  rpcUrls: [CHAIN.rpcUrl],
  blockExplorerUrls: [LINKS.explorerBase],
};

// Contract limits mirrored from contracts/waymark.py (get_info returns the same numbers live).
export const LIMITS = {
  minBudgetWei: 10n ** 15n,
  minStakeWei: 10n ** 14n,
  maxClaims: 16,
  maxClaimsPerHunter: 4,
  maxBriefBytes: 12000,
  maxReportBytes: 12000,
  minWindow: 120,
  maxHuntHorizon: 30 * 24 * 3600,
  maxRevealWindow: 7 * 24 * 3600,
  reviewWindow: 3 * 24 * 3600,
  maxId: 64,
  maxTitle: 120,
  maxSummary: 600,
  duplicateForfeitBps: 2500,
};

// Practice mode swaps the chain for an in-browser simulation. Used for the demo video and for
// learning the flow without GEN. It never signs or sends anything.
export const PRACTICE_KEY = "waymark.practice";

// Demo video. "local" plays the bundled MP4 (downloaded once into memory so seeking and chapters work on any host,
// even one that ignores HTTP Range requests). "youtube" embeds the YouTube upload instead.
export const DEMO_SOURCE = "local";
export const DEMO_YOUTUBE_ID = "SvVBq18ghyA";
export const DEMO_YOUTUBE_URL = DEMO_YOUTUBE_ID ? `https://youtu.be/${DEMO_YOUTUBE_ID}` : "";
