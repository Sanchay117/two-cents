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

  const address = readFileSync(addressFile, "utf8").trim();
  console.log(`${role.padEnd(7)} ${node.name}`);
  console.log(`        address  ${address}`);
  console.log(`        rpc      ${node.rpcUrl}   p2p port ${node.p2pPort}`);
}

console.log("\nFund each address at https://faucet.nervos.org/, then run `npm run fiber:start`.");
