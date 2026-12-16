// Settings shared by the web server and the Fiber scripts.
// Everything can be overridden with environment variables.
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

export const ROOT_DIR = root;
export const FIBER_DIR = process.env.FIBER_DIR || `${root}.fiber/`;
export const DATA_DIR = process.env.DATA_DIR || `${root}data/`;

// Two Fiber nodes run beside the app.
// payer:  Two Cents' payout node. Founders' study budgets sit in its channel.
// wallet: the testers' wallet node. Testers are paid into it, one invoice per payout.
export const NODES = {
  payer: {
    name: "two-cents-payer",
    rpcUrl: process.env.FIBER_PAYER_RPC || "http://127.0.0.1:8237",
    rpcPort: 8237,
    p2pPort: 8238,
  },
  wallet: {
    name: "two-cents-wallet",
    rpcUrl: process.env.FIBER_WALLET_RPC || "http://127.0.0.1:8247",
    rpcPort: 8247,
    p2pPort: 8248,
  },
};

// A public testnet node listed in Fiber's docs (docs/public-nodes.md, "node1",
// which calls itself CkbaNode-1). The payer node keeps a public channel with
// it, so testers can withdraw to their own Fiber node:
// wallet node -> payer node -> hub -> ... -> the tester's node.
export const HUB = {
  name: "CkbaNode-1",
  pubkey: process.env.FIBER_HUB_PUBKEY || "02b6d4e3ab86a2ca2fad6fae0ecb2e1e559e0b911939872a90abdda6d20302be71",
  // It accepts a CKB channel on its own once the opener's side holds 400 CKB.
  // Fiber's guide says to put in 499, as 99 CKB of each side is held back,
  // but our channels held back 100, so 499 would leave 399.
  ckbChannelMin: 500,
};

// CKB testnet (Pudge) JSON-RPC used for balance checks.
export const CKB_RPC_URL = process.env.CKB_RPC_URL || "https://testnet.ckbapp.dev/";

// Fiber invoices on testnet use the "Fibt" currency.
export const CURRENCY = "Fibt";

// What Two Cents can pay testers in. All use 8 decimal places, so amounts are
// stored the same way: 100,000,000 units = 1 CKB, 1 RUSD or 1 cWBTC.
// - CKB:   CKB's own coin, over the CKB channel.
// - RUSD:  a dollar stablecoin on CKB (from Stable++), over a channel funded
//          with RUSD. Fiber's testnet config already whitelists it.
// - cWBTC: test bitcoin made for trying Fiber's token channels; Fiber's own
//          stablecoin guide uses it now that testnet RUSD is hard to get.
//          https://faucet-cwbtc.ckb.dev/ sends 100 to any testnet address.
//          Not a stablecoin. Both nodes' configs must whitelist it.
// demo: the home page payout. sample: a sample test's reward.
// min, max, step, suggested: what a founder can offer per tester.
// channelMin: the smallest channel the wallet node accepts on its own
// (auto_accept_amount in its config), in whole tokens.
// recycleAt: once demo money owed to nobody reaches this, the wallet node
// pays it back to the payer node (see recycle() in payouts.js).
export const ASSETS = {
  CKB: {
    symbol: "CKB",
    udtScript: null,
    demo: 200_000_000n,
    sample: 200_000_000n,
    min: 1,
    max: 50,
    step: 1,
    suggested: 5,
    recycleAt: 20_000_000_000n, // 200 CKB
  },
  RUSD: {
    symbol: "RUSD",
    udtScript: {
      code_hash: "0x1142755a044bf2ee358cba9f2da187ce928c91cd4dc8692ded0337efa677d21a",
      hash_type: "type",
      args: "0x878fcc6f1f08d48e87bb1c3b3d5083f23f8a39c5d5c764f253b55b998526439b",
    },
    // Two cents for the demo, a quarter for a sample test.
    demo: 2_000_000n,
    sample: 25_000_000n,
    min: 0.1,
    max: 5,
    step: 0.05,
    suggested: 1,
    channelMin: 10,
    recycleAt: 500_000_000n, // 5 RUSD
  },
  cWBTC: {
    symbol: "cWBTC",
    udtScript: {
      code_hash: "0x25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb",
      hash_type: "type",
      args: "0x9a1086531ed6dc69e0bd44cef5278e03faf3015b31aff60b08fb87663ce8507100000000",
    },
    demo: 20_000n, // 0.0002
    sample: 250_000n, // 0.0025
    min: 0.0001,
    max: 0.05,
    step: 0.0001,
    suggested: 0.001,
    channelMin: 10,
    recycleAt: 1_000_000n, // 0.01 cWBTC
  },
};

// Finds an asset by name, ignoring case ("cwbtc" works too).
export const assetKey = (name) => Object.keys(ASSETS).find((k) => k.toLowerCase() === String(name ?? "").toLowerCase());

// Set PAYOUT_ASSET=RUSD or cWBTC once a channel in that token is open
// (npm run fiber:channel -- --asset cWBTC 20).
export const PAYOUT_ASSET = assetKey(process.env.PAYOUT_ASSET) ?? "CKB";

// RECYCLE_AT=50 recycles demo money in the payout currency at 50 whole tokens
// instead of the default above.
if (process.env.RECYCLE_AT) {
  ASSETS[PAYOUT_ASSET].recycleAt = BigInt(Math.round(Number(process.env.RECYCLE_AT) * 1e8));
}

export const PORT = Number(process.env.PORT || 4317);
// HOST=127.0.0.1 on a server, so the app is only reachable through the proxy
// in front of it. Unset, it listens on every interface (handy for trying it
// from a phone on the same Wi-Fi).
export const HOST = process.env.HOST || undefined;

// Set TRUST_PROXY=1 only behind your own reverse proxy (Caddy, nginx). The demo
// rate limit then reads the visitor's address from the last X-Forwarded-For
// entry, the one the proxy added.
export const TRUST_PROXY = process.env.TRUST_PROXY === "1";

// Sample tests pay anyone who sends a report, out of Two Cents' own channel.
// On top of the limit per address, they pay for at most this many reports in
// any 24 hours, across everyone.
export const SAMPLE_PAYOUTS_PER_DAY = Number(process.env.SAMPLE_PAYOUTS_PER_DAY || 100);

// How long a payout or withdrawal request waits for Fiber to settle before
// answering "still settling". The payment carries on, and is checked every
// 5 seconds until Fiber says how it ended. The tests shorten it.
export const SETTLE_WAIT_MS = Number(process.env.SETTLE_WAIT_MS || 30_000);

// The home page's median, fastest and slowest payout times count only payouts
// from this moment on when it's set, e.g. TIMES_SINCE=2026-12-09T13:34:00Z.
// The live site sets it to when it moved to its server: its first payouts ran
// on a laptop and were faster than the server has ever been.
export const TIMES_SINCE = (() => {
  const value = process.env.TIMES_SINCE;
  if (!value) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time)) throw new Error(`TIMES_SINCE must be a date and time like 2026-12-09T13:34:00Z, not "${value}"`);
  return time;
})();
