// Connects the payer node to the wallet node and opens a payment channel
// between them, funded by the payer. Waits until the funding transaction is
// confirmed on CKB testnet and the channel is ready for payments.
//
// usage: npm run fiber:channel -- [amount in CKB, default 3000]
import { NODES } from "../server/config.js";
import { SHANNONS_PER_CKB, ckb, fiberClient, hex, peerIdFromPubkey } from "../server/fiber.js";

const amountCkb = BigInt(process.argv[2] || 3000);
const payer = fiberClient(NODES.payer.rpcUrl);
const wallet = fiberClient(NODES.wallet.rpcUrl);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const walletInfo = await wallet.nodeInfo();
const walletPubkey = walletInfo.pubkey;

const ready = (await payer.listChannels({ pubkey: walletPubkey })).channels.find(
  (c) => c.state.state_name === "ChannelReady",
);
if (ready) {
  console.log(`A channel is already ready: ${ready.channel_id} (local ${ckb(ready.local_balance)} CKB).`);
  process.exit(0);
}

// 1. Connect the two nodes over Fiber's peer-to-peer protocol.
const address = `/ip4/127.0.0.1/tcp/${NODES.wallet.p2pPort}/p2p/${peerIdFromPubkey(walletPubkey)}`;
console.log(`connecting payer -> wallet at ${address}`);
await payer.connectPeer(address);
for (let i = 0; i < 20; i++) {
  const { peers } = await payer.listPeers();
  if (peers.some((p) => p.pubkey === walletPubkey)) break;
  await sleep(500);
}

// 2. Ask to open a private channel. The payer locks `amountCkb` on chain.
const { temporary_channel_id } = await payer.openChannel({
  pubkey: walletPubkey,
  funding_amount: hex(amountCkb * SHANNONS_PER_CKB),
  public: false,
});
console.log(`open_channel sent, temporary id ${temporary_channel_id}`);

// 3. Wait for the funding transaction to confirm (usually a minute or two).
const started = Date.now();
let last = "";
for (;;) {
  const { channels } = await payer.listChannels({ pubkey: walletPubkey });
  const channel = channels[0];
  const state = channel ? channel.state.state_name : "waiting";
  if (state !== last) {
    console.log(`${Math.round((Date.now() - started) / 1000)}s  ${state}`);
    last = state;
  }
  if (state === "ChannelReady") {
    console.log(`channel ready: ${channel.channel_id}`);
    console.log(`funding outpoint: ${channel.channel_outpoint}`);
    console.log(`payer can send ${ckb(channel.local_balance)} CKB`);
    break;
  }
  if (state === "Closed") throw new Error("channel closed while opening; check .fiber/nodes/*/fnn.log");
  if (Date.now() - started > 15 * 60_000) throw new Error("gave up after 15 minutes");
  await sleep(3000);
}
process.exit(0);
