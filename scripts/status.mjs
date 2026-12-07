// Shows each local Fiber node: identity, peers, channels, and the CKB and RUSD
// its address holds on chain.
import { readFileSync } from "node:fs";
import { ccc } from "@ckb-ccc/core";
import { ASSETS, FIBER_DIR, NODES } from "../server/config.js";
import { big, fiberClient, sameScript } from "../server/fiber.js";

const client = new ccc.ClientPublicTestnet();
const RUSD = ASSETS.RUSD.udtScript;
const amount = (units) => (Number(big(units)) / 1e8).toLocaleString("en-US", { maximumFractionDigits: 8 });
const symbol = (c) => (sameScript(c.funding_udt_type_script, RUSD) ? "RUSD" : c.funding_udt_type_script ? "UDT" : "CKB");

// RUSD sits in cells that carry the RUSD type script; the amount is the first 16 bytes of each cell's data.
const rusdType = ccc.Script.from({ codeHash: RUSD.code_hash, hashType: RUSD.hash_type, args: RUSD.args });
async function rusdOnChain(lock) {
  let total = 0n;
  for await (const cell of client.findCellsByLock(lock, rusdType)) total += ccc.udtBalanceFrom(cell.outputData);
  return total;
}

for (const [role, node] of Object.entries(NODES)) {
  const address = readFileSync(`${FIBER_DIR}nodes/${role}/address.txt`, "utf8").trim();
  const { script } = await ccc.Address.fromString(address, client);
  const [onChain, rusd] = await Promise.all([client.getBalance([script]), rusdOnChain(script)]);
  console.log(`\n${role}  on-chain ${ccc.fixedPointToString(onChain)} CKB and ${amount(rusd)} RUSD  ${address}`);
  try {
    const fiber = fiberClient(node.rpcUrl);
    const info = await fiber.nodeInfo();
    console.log(`  fiber ${info.version}  pubkey ${info.pubkey}`);
    console.log(`  peers ${big(info.peers_count)}  channels ${big(info.channel_count)}  pending ${big(info.pending_channel_count)}`);
    console.log(`  addresses ${info.addresses.join(" ")}`);
    const { channels } = await fiber.listChannels({});
    for (const c of channels) {
      const unit = symbol(c);
      console.log(`  ${unit} channel ${c.channel_id.slice(0, 18)}… ${c.state.state_name}  local ${amount(c.local_balance)} ${unit}  remote ${amount(c.remote_balance)} ${unit}  peer ${c.pubkey.slice(0, 12)}…`);
    }
  } catch (err) {
    console.log(`  node not reachable at ${node.rpcUrl}: ${err.message}`);
  }
}
process.exit(0);
