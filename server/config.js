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

// CKB testnet (Pudge) JSON-RPC used for balance checks.
export const CKB_RPC_URL = process.env.CKB_RPC_URL || "https://testnet.ckbapp.dev/";

// Fiber invoices on testnet use the "Fibt" currency.
export const CURRENCY = "Fibt";

// What Two Cents pays testers in. Both use 8 decimal places, so amounts are
// stored the same way: 100,000,000 units = 1 CKB or 1 RUSD.
// - CKB:  CKB's own coin, over the CKB channel.
// - RUSD: a dollar stablecoin on CKB (from Stable++), over a channel funded with
//   RUSD. Fiber's testnet config already whitelists it.
export const ASSETS = {
  CKB: { symbol: "CKB", udtScript: null, demo: 200_000_000n, sample: 200_000_000n, min: 1, max: 50, step: 1 },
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
  },
};

// Set PAYOUT_ASSET=RUSD once the RUSD channel is open (npm run fiber:channel -- --rusd 20).
export const PAYOUT_ASSET = process.env.PAYOUT_ASSET === "RUSD" ? "RUSD" : "CKB";

export const PORT = Number(process.env.PORT || 4317);
