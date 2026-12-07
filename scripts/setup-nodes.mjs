// Creates the two local Fiber testnet nodes (payer and wallet).
// For each node it makes a data folder, a fresh CKB private key, a random
// password for fnn to encrypt that key with, and a copy of the testnet config.
// It prints each node's CKB testnet address so you can fund it from the faucet.
// Running it again never replaces an existing key.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { ccc } from "@ckb-ccc/core";
import { FIBER_DIR, NODES } from "../server/config.js";

const template = `${FIBER_DIR}testnet-config.yml`;
if (!existsSync(template)) {
  console.error("Missing .fiber/testnet-config.yml. Run `npm run fiber:get` first.");
  process.exit(1);
}

const client = new ccc.ClientPublicTestnet();

// Fiber's testnet config only whitelists RUSD. This adds cWBTC, the test token
// Fiber's own stablecoin guide uses, so the nodes can open a channel in it:
// https://www.fiber.world/docs/quick-start/transfer-stablecoin
// The args are a pattern, hence ^ and $. 1000000000 = 10 cWBTC.
const CWBTC = `    - name: cWBTC
      script:
        code_hash: "0x25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb"
        hash_type: type
        args: "^0x9a1086531ed6dc69e0bd44cef5278e03faf3015b31aff60b08fb87663ce8507100000000$"
      cell_deps:
        - cell_dep:
            out_point:
              tx_hash: "0xbf6fb538763efec2a70a6a3dcb7242787087e1030c4e7d86585bc63a9d337f5f"
              index: "0x0"
            dep_type: code
      auto_accept_amount: 1000000000
`;
function whitelistCwbtc(file) {
  const text = readFileSync(file, "utf8");
  if (text.includes("name: cWBTC")) return false;
  if (!text.includes("  udt_whitelist:\n")) throw new Error(`${file} has no udt_whitelist to add cWBTC to.`);
  writeFileSync(file, text.replace("  udt_whitelist:\n", `  udt_whitelist:\n${CWBTC}`));
  return true;
}

for (const [role, node] of Object.entries(NODES)) {
  const dir = `${FIBER_DIR}nodes/${role}/`;
  mkdirSync(`${dir}ckb`, { recursive: true });

  const keyFile = `${dir}ckb/key`;
  const addressFile = `${dir}address.txt`;
  const passwordFile = `${dir}password`;

  if (!existsSync(keyFile)) {
    const privateKey = randomBytes(32).toString("hex");
    // fnn reads the key as plain hex and encrypts it on first start.
    writeFileSync(keyFile, privateKey, { mode: 0o600 });
    writeFileSync(passwordFile, randomBytes(24).toString("hex"), { mode: 0o600 });

    const signer = new ccc.SignerCkbPrivateKey(client, `0x${privateKey}`);
    const address = await signer.getRecommendedAddress();
    writeFileSync(addressFile, `${address}\n`);
  }

  if (!existsSync(`${dir}config.yml`)) copyFileSync(template, `${dir}config.yml`);
  const added = whitelistCwbtc(`${dir}config.yml`);

  const address = readFileSync(addressFile, "utf8").trim();
  console.log(`${role.padEnd(7)} ${node.name}`);
  console.log(`        address  ${address}`);
  console.log(`        rpc      ${node.rpcUrl}   p2p port ${node.p2pPort}`);
  if (added) console.log("        added cWBTC to the token whitelist (restart the nodes if they're running)");
}

console.log("\nFund each address at https://faucet.nervos.org/, then run `npm run fiber:start`.");
