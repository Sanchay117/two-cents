// Sends one small payment from the payer node to the wallet node and prints
// how long Fiber took to settle it. A quick check that the channel works.
//
// usage: npm run fiber:test-payment -- [amount in CKB, default 2]
import { CURRENCY, NODES } from "../server/config.js";
import { SHANNONS_PER_CKB, big, ckb, fiberClient, hex } from "../server/fiber.js";

const amount = BigInt(process.argv[2] || 2) * SHANNONS_PER_CKB;
const payer = fiberClient(NODES.payer.rpcUrl);
const wallet = fiberClient(NODES.wallet.rpcUrl);

const { invoice_address, invoice } = await wallet.newInvoice({
  amount: hex(amount),
  currency: CURRENCY,
  description: "Two Cents channel check",
  expiry: hex(600),
});
console.log(`invoice ${invoice_address.slice(0, 40)}…`);
console.log(`payment hash ${invoice.data.payment_hash}`);

const t0 = performance.now();
let payment = await payer.sendPayment({ invoice: invoice_address });
while (payment.status === "Created" || payment.status === "Inflight") {
  await new Promise((r) => setTimeout(r, 10));
  payment = await payer.getPayment(invoice.data.payment_hash);
}
const ms = Math.round(performance.now() - t0);
console.log(`status ${payment.status} in ${ms} ms, fee ${ckb(payment.fee)} CKB${payment.failed_error ? `, error ${payment.failed_error}` : ""}`);

// The CKB channel, not a token one (funding_udt_type_script is null for CKB).
const { channels } = await payer.listChannels({ pubkey: (await wallet.nodeInfo()).pubkey });
const c = channels.find((x) => x.state.state_name === "ChannelReady" && !x.funding_udt_type_script);
console.log(`channel balances: payer ${ckb(c.local_balance)} CKB, wallet ${ckb(c.remote_balance)} CKB`);
const status = await wallet.getInvoice(invoice.data.payment_hash);
console.log(`wallet sees the invoice as ${status.status}; amount ${ckb(big(status.invoice.amount))} CKB`);
process.exit(payment.status === "Success" ? 0 : 1);
