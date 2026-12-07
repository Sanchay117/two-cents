// A small JSON-RPC client for a Fiber node (fnn).
// Fiber sends numbers as hex strings ("0x64"), so amounts are handled as BigInt.
// RPC reference: https://github.com/nervosnetwork/fiber/blob/v0.11.0-rc1/crates/fiber-lib/src/rpc/README.md

import { createHash } from "node:crypto";

let nextId = 1;

export class FiberError extends Error {
  constructor(method, error) {
    super(`${method}: ${error?.message || JSON.stringify(error)}`);
    this.rpcError = error;
  }
}

export function fiberClient(rpcUrl) {
  async function call(method, params) {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // Fiber takes one params object wrapped in an array, or no params at all.
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params: params ? [params] : [] }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await res.json();
    if (body.error) throw new FiberError(method, body.error);
    return body.result;
  }

  return {
    call,
    nodeInfo: () => call("node_info", undefined),
    listPeers: () => call("list_peers", undefined),
    // By multiaddr, or by pubkey for a node the local graph already knows.
    connectPeer: (address) => call("connect_peer", { address }),
    connectPubkey: (pubkey) => call("connect_peer", { pubkey }),
    parseInvoice: (invoice) => call("parse_invoice", { invoice }),
    listChannels: (params = {}) => call("list_channels", params),
    openChannel: (params) => call("open_channel", params),
    updateChannel: (params) => call("update_channel", params),
    newInvoice: (params) => call("new_invoice", params),
    getInvoice: (paymentHash) => call("get_invoice", { payment_hash: paymentHash }),
    sendPayment: (params) => call("send_payment", params),
    getPayment: (paymentHash) => call("get_payment", { payment_hash: paymentHash }),
  };
}

// A Fiber peer ID is the base58 multihash (sha2-256) of the node's compressed pubkey.
// We need it to dial a node by address: /ip4/127.0.0.1/tcp/8248/p2p/<peer id>.
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function peerIdFromPubkey(pubkeyHex) {
  const digest = createHash("sha256").update(Buffer.from(pubkeyHex.replace(/^0x/, ""), "hex")).digest();
  const bytes = Buffer.concat([Buffer.from([0x12, 0x20]), digest]);
  let n = BigInt(`0x${bytes.toString("hex")}`);
  let out = "";
  while (n > 0n) {
    out = BASE58[Number(n % 58n)] + out;
    n /= 58n;
  }
  return out;
}

// Hex helpers. Fiber uses 0x-prefixed hex for every integer.
export const hex = (n) => `0x${BigInt(n).toString(16)}`;
export const big = (h) => (h === undefined || h === null ? 0n : BigInt(h));

// Whether two type scripts are the same. A channel's UDT script is null for a
// CKB channel, so two nulls match too.
export const sameScript = (a, b) =>
  (!a && !b) || (!!a && !!b && a.code_hash === b.code_hash && a.hash_type === b.hash_type && a.args === b.args);

// A parsed invoice carries its token as the molecule encoding of the type
// script (the "udt_script" attribute), so this encodes ours the same way to
// compare them. A Script is a molecule table: total size, three field
// offsets, then code_hash (32 bytes), hash_type (1 byte) and args (a 4-byte
// length followed by the bytes). Every number is a little-endian u32.
const HASH_TYPES = { data: 0, type: 1, data1: 2, data2: 4 };
export function scriptMolecule(script) {
  const codeHash = Buffer.from(script.code_hash.replace(/^0x/, ""), "hex");
  const args = Buffer.from(script.args.replace(/^0x/, ""), "hex");
  const u32 = (n) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
  };
  const header = 4 + 3 * 4;
  const argsField = Buffer.concat([u32(args.length), args]);
  const total = header + 32 + 1 + argsField.length;
  return `0x${Buffer.concat([
    u32(total),
    u32(header),
    u32(header + 32),
    u32(header + 33),
    codeHash,
    Buffer.from([HASH_TYPES[script.hash_type]]),
    argsField,
  ]).toString("hex")}`;
}

// One attribute of a parsed invoice, e.g. invoiceAttr(parsed, "expiry_time").
export const invoiceAttr = (parsed, key) => parsed.data.attrs.find((a) => key in a)?.[key];

// 1 CKB = 100,000,000 shannons.
export const SHANNONS_PER_CKB = 100_000_000n;
export const ckb = (shannons) => Number(big(shannons)) / 1e8;
