// Shows each local Fiber node: identity, peers, channels and on-chain CKB.
import { readFileSync } from "node:fs";
import { ccc } from "@ckb-ccc/core";
import { FIBER_DIR, NODES } from "../server/config.js";
import { big, ckb, fiberClient } from "../server/fiber.js";

const client = new ccc.ClientPublicTestnet();

for (const [role, node] of Object.entries(NODES)) {
  const address = readFileSync(`${FIBER_DIR}nodes/${role}/address.txt`, "utf8").trim();
  const { script } = await ccc.Address.fromString(address, client);
  const onChain = await client.getBalance([script]);
  console.log(`\n${role}  on-chain ${ccc.fixedPointToString(onChain)} CKB  ${address}`);
  try {
    const fiber = fiberClient(node.rpcUrl);
    const info = await fiber.nodeInfo();
    console.log(`  fiber ${info.version}  pubkey ${info.pubkey}`);
    console.log(`  peers ${big(info.peers_count)}  channels ${big(info.channel_count)}  pending ${big(info.pending_channel_count)}`);
    console.log(`  addresses ${info.addresses.join(" ")}`);
    const { channels } = await fiber.listChannels({});
    for (const c of channels) {
      console.log(`  channel ${c.channel_id.slice(0, 18)}… ${c.state.state_name}  local ${ckb(c.local_balance)} CKB  remote ${ckb(c.remote_balance)} CKB  peer ${c.pubkey.slice(0, 12)}…`);
    }
  } catch (err) {
    console.log(`  node not reachable at ${node.rpcUrl}: ${err.message}`);
  }
}
process.exit(0);
