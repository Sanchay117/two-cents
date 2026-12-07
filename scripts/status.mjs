// Shows each local Fiber node: identity, peers, channels, and the CKB and
// tokens (RUSD, cWBTC) its address holds on chain.
import { readFileSync } from "node:fs";
import { ccc } from "@ckb-ccc/core";
import { ASSETS, FIBER_DIR, NODES } from "../server/config.js";
import { big, fiberClient, sameScript } from "../server/fiber.js";

const client = new ccc.ClientPublicTestnet();
const TOKENS = Object.values(ASSETS).filter((a) => a.udtScript);
const amount = (units) => (Number(big(units)) / 1e8).toLocaleString("en-US", { maximumFractionDigits: 8 });
const symbol = (c) => (Object.values(ASSETS).find((a) => sameScript(c.funding_udt_type_script, a.udtScript)) ?? { symbol: "UDT" }).symbol;

// A token sits in cells that carry its type script; the amount is the first 16 bytes of each cell's data.
async function tokenOnChain(lock, { udtScript: s }) {
  const type = ccc.Script.from({ codeHash: s.code_hash, hashType: s.hash_type, args: s.args });
  let total = 0n;
  for await (const cell of client.findCellsByLock(lock, type)) total += ccc.udtBalanceFrom(cell.outputData);
  return total;
}

for (const [role, node] of Object.entries(NODES)) {
  const address = readFileSync(`${FIBER_DIR}nodes/${role}/address.txt`, "utf8").trim();
  const { script } = await ccc.Address.fromString(address, client);
  const [onChain, ...tokens] = await Promise.all([client.getBalance([script]), ...TOKENS.map((t) => tokenOnChain(script, t))]);
  const held = TOKENS.map((t, i) => `${amount(tokens[i])} ${t.symbol}`).join(", ");
  console.log(`\n${role}  on-chain ${ccc.fixedPointToString(onChain)} CKB, ${held}  ${address}`);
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
