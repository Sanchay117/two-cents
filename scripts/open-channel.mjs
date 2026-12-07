// Connects the payer node to the wallet node and opens a payment channel
// between them, funded by the payer. Waits until the funding transaction is
// confirmed on CKB testnet and the channel is ready for payments.
//
// usage: npm run fiber:channel -- [amount in CKB, default 3000]
//        npm run fiber:channel -- --asset cWBTC [amount, default 20]
//        npm run fiber:channel -- --asset RUSD [amount, default 20]   (or --rusd)
//
// There is one channel per currency. A token channel needs that much of the
// token in the payer node's address on chain first (see npm run fiber:status),
// and at least 10 of it: the wallet node won't accept a smaller one
// (auto_accept_amount in its config). Both nodes must whitelist the token.
import { ASSETS, NODES, assetKey } from "../server/config.js";
import { big, fiberClient, hex, peerIdFromPubkey, sameScript } from "../server/fiber.js";

const args = process.argv.slice(2);
const at = args.indexOf("--asset");
const name = args.includes("--rusd") ? "RUSD" : at >= 0 ? args[at + 1] : "CKB";
const asset = ASSETS[assetKey(name)];
if (!asset) throw new Error(`Unknown asset "${name}". Use one of: ${Object.keys(ASSETS).join(", ")}.`);
const amountArg = args.find((a, i) => !a.startsWith("--") && !(at >= 0 && i === at + 1));
const amount = Number(amountArg ?? (asset.udtScript ? 20 : 3000));
if (!(amount > 0)) throw new Error("The amount must be a number above 0.");
if (asset.channelMin && amount < asset.channelMin) {
  throw new Error(`A ${asset.symbol} channel needs at least ${asset.channelMin} ${asset.symbol}; the wallet node won't accept a smaller one.`);
}
const units = BigInt(Math.round(amount * 1e8));
const show = (n) => `${Number(big(n)) / 1e8} ${asset.symbol}`;

const payer = fiberClient(NODES.payer.rpcUrl);
const wallet = fiberClient(NODES.wallet.rpcUrl);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const walletPubkey = (await wallet.nodeInfo()).pubkey;
const list = async () =>
  (await payer.listChannels({ pubkey: walletPubkey, include_closed: true })).channels.filter((c) =>
    sameScript(c.funding_udt_type_script, asset.udtScript),
  );

const old = await list();
const ready = old.find((c) => c.state.state_name === "ChannelReady");
if (ready) {
  console.log(`A ${asset.symbol} channel is already ready: ${ready.channel_id} (payer can send ${show(ready.local_balance)}).`);
  process.exit(0);
}
// Channels that closed before this run don't count.
const closedBefore = new Set(old.filter((c) => c.state.state_name === "Closed").map((c) => c.channel_id));
const opening = old.find((c) => !closedBefore.has(c.channel_id));

if (opening) {
  console.log(`A ${asset.symbol} channel is already opening (${opening.state.state_name}), so this waits for it instead of opening another.`);
} else {
  // 1. Connect the two nodes over Fiber's peer-to-peer protocol, unless they already are.
  const connected = async () => (await payer.listPeers()).peers.some((p) => p.pubkey === walletPubkey);
  if (!(await connected())) {
    const address = `/ip4/127.0.0.1/tcp/${NODES.wallet.p2pPort}/p2p/${peerIdFromPubkey(walletPubkey)}`;
    console.log(`connecting payer -> wallet at ${address}`);
    await payer.connectPeer(address);
    for (let i = 0; i < 20 && !(await connected()); i++) await sleep(500);
  }

  // 2. Ask to open a private channel. The payer locks the amount on chain.
  const { temporary_channel_id } = await payer.openChannel({
    pubkey: walletPubkey,
    funding_amount: hex(units),
    public: false,
    ...(asset.udtScript && { funding_udt_type_script: asset.udtScript }),
  });
  console.log(`open_channel sent for ${show(units)}, temporary id ${temporary_channel_id}`);
}

// 3. Wait for the funding transaction to confirm (usually a minute or two).
const started = Date.now();
let last = "";
for (;;) {
  const channel = (await list()).find((c) => !closedBefore.has(c.channel_id));
  const state = channel ? channel.state.state_name : "waiting";
  if (state !== last) {
    console.log(`${Math.round((Date.now() - started) / 1000)}s  ${state}`);
    last = state;
  }
  if (state === "ChannelReady") {
    console.log(`channel ready: ${channel.channel_id}`);
    console.log(`funding outpoint: ${channel.channel_outpoint}`);
    console.log(`payer can send ${show(channel.local_balance)}`);
    if (asset.udtScript) console.log(`To pay testers in ${asset.symbol}, restart the app with PAYOUT_ASSET=${asset.symbol}.`);
    break;
  }
  if (state === "Closed") {
    const hint = asset.udtScript ? ` Does the payer's address hold enough ${asset.symbol}? See npm run fiber:status.` : "";
    throw new Error(`The channel closed while opening.${hint} Check .fiber/nodes/*/fnn.log.`);
  }
  if (Date.now() - started > 15 * 60_000) throw new Error("Gave up after 15 minutes. Check .fiber/nodes/*/fnn.log.");
  await sleep(3000);
}
process.exit(0);
