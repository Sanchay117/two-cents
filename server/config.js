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

export const PORT = Number(process.env.PORT || 4317);
