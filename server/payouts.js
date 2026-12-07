// Paying a tester over Fiber.
//
// 1. The wallet node (where testers' balances live) creates an invoice for the
//    exact payout amount, in CKB or in RUSD.
// 2. The payer node (Two Cents' payout node, holding founders' budgets) pays
//    that invoice over the payment channel between the two nodes. A RUSD
//    invoice goes over the channel funded with RUSD.
// 3. We poll the payer node until Fiber reports Success, and record how long
//    it took, the payment hash and the fee.
import { randomUUID } from "node:crypto";
import { ASSETS, CURRENCY, NODES, PAYOUT_ASSET } from "./config.js";
import { db, now } from "./db.js";
import { big, fiberClient, hex, sameScript } from "./fiber.js";

export const payer = fiberClient(NODES.payer.rpcUrl);
export const wallet = fiberClient(NODES.wallet.rpcUrl);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Payments go out one at a time, so two clicks can never race each other.
let queue = Promise.resolve();
function serial(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

export function payTester({ testerId, reportId = null, amount, asset = "CKB", description, isDemo = false }) {
  return serial(() => pay({ testerId, reportId, amount, asset, description, isDemo }));
}

async function pay({ testerId, reportId, amount, asset, description, isDemo }) {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO payouts (id, report_id, tester_id, amount, asset, status, is_demo, created_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
  ).run(id, reportId, testerId, amount, asset, isDemo ? 1 : 0, now());

  try {
    const udt = ASSETS[asset].udtScript;
    const { invoice_address: invoice, invoice: parsed } = await wallet.newInvoice({
      amount: hex(amount),
      currency: CURRENCY,
      description: description.slice(0, 180),
      expiry: hex(600),
      ...(udt && { udt_type_script: udt }),
    });
    const paymentHash = parsed.data.payment_hash;

    const started = performance.now();
    let payment = await payer.sendPayment({ invoice });
    while (payment.status === "Created" || payment.status === "Inflight") {
      if (performance.now() - started > 30_000) throw new Error("Payment did not settle within 30 seconds.");
      await sleep(10);
      payment = await payer.getPayment(paymentHash);
    }
    const settleMs = Math.max(1, Math.round(performance.now() - started));
    if (payment.status !== "Success") throw new Error(payment.failed_error || `Payment ${payment.status}`);

    db.prepare(
      `UPDATE payouts SET status = 'paid', invoice = ?, payment_hash = ?, fee = ?, settle_ms = ?, settled_at = ?
       WHERE id = ?`,
    ).run(invoice, paymentHash, Number(big(payment.fee)), settleMs, now(), id);
    if (reportId) db.prepare(`UPDATE reports SET status = 'paid' WHERE id = ?`).run(reportId);
    return getPayout(id);
  } catch (err) {
    // The raw error is kept for us; the visitor gets it in plain words.
    db.prepare(`UPDATE payouts SET status = 'failed', error = ? WHERE id = ?`).run(String(err.message), id);
    throw plainError(err, asset);
  }
}

// Fiber says "max outbound liquidity 0 is insufficient" when the payer has no
// open channel in that currency, and a non-zero number when the channel is
// open but too empty for this payout.
function plainError(err, asset) {
  const message = String(err.message);
  let plain = null;
  if (/max outbound liquidity 0 /.test(message)) plain = `There's no ${asset} payout channel open yet, so this can't be paid.`;
  else if (/max outbound liquidity/.test(message)) plain = `The ${asset} payout channel doesn't have enough left to pay this.`;
  if (!plain) return err;
  const out = new Error(plain);
  out.status = 503;
  return out;
}

export function getPayout(id) {
  return db.prepare(`SELECT * FROM payouts WHERE id = ?`).get(id);
}

// The payment channel between the two nodes for one currency, as the payer
// node sees it. There is one channel per currency.
let walletPubkey;
export async function channelState(asset = PAYOUT_ASSET) {
  walletPubkey ??= (await wallet.nodeInfo()).pubkey;
  const { channels } = await payer.listChannels({ pubkey: walletPubkey });
  const mine = channels.filter((c) => sameScript(c.funding_udt_type_script, ASSETS[asset].udtScript));
  const channel = mine.find((c) => c.state.state_name === "ChannelReady") || mine[0];
  if (!channel) return null;
  return {
    asset,
    id: channel.channel_id,
    state: channel.state.state_name,
    // channel_outpoint is the funding transaction hash followed by a 4-byte index.
    fundingTx: channel.channel_outpoint ? channel.channel_outpoint.slice(0, 66) : null,
    payerBalance: Number(big(channel.local_balance)),
    walletBalance: Number(big(channel.remote_balance)),
    isPublic: channel.is_public,
  };
}
