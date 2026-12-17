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
import { ASSETS, CURRENCY, NODES, PAYOUT_ASSET, SETTLE_WAIT_MS } from "./config.js";
import { db, now, owedToPeople } from "./db.js";
import { big, fiberClient, hex, sameScript } from "./fiber.js";

export const payer = fiberClient(NODES.payer.rpcUrl);
export const wallet = fiberClient(NODES.wallet.rpcUrl);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Payments go out one at a time, through this queue.
let queue = Promise.resolve();
export function serial(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

export function payTester({ testerId, reportId = null, amount, asset = "CKB", description, isDemo = false }) {
  return serial(() => pay({ testerId, reportId, amount, asset, description, isDemo }));
}

const refuse = (status, message) => Object.assign(new Error(message), { status });

async function pay({ testerId, reportId, amount, asset, description, isDemo }) {
  // A report is paid once. Two tabs or a double click can send two approvals at
  // the same moment; this check and the insert below run inside the queue, with
  // nothing in between, so the second approval always sees the first.
  if (reportId) {
    const report = db.prepare(`SELECT status FROM reports WHERE id = ?`).get(reportId);
    const live = db.prepare(`SELECT status FROM payouts WHERE report_id = ? AND status != 'failed'`).get(reportId);
    if (report?.status === "paid" || live?.status === "paid") throw refuse(409, "This report has already been paid.");
    if (live) throw refuse(409, "This report's payment is still settling.");
    if (report?.status === "declined") throw refuse(409, "This report was declined.");
  }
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
    // Saved before sending, so a payment that outlasts this request (or a
    // restart) can still be looked up.
    db.prepare(`UPDATE payouts SET invoice = ?, payment_hash = ? WHERE id = ?`).run(invoice, paymentHash, id);

    const before = await channelState(asset).catch(() => null);
    const started = performance.now();
    let payment = await payer.sendPayment({ invoice });
    while (payment.status === "Created" || payment.status === "Inflight") {
      if (performance.now() - started > SETTLE_WAIT_MS) {
        // Slow isn't failed: Fiber may still settle it. It stays pending, and
        // watch() records the result when Fiber reports one.
        watch(id);
        throw refuse(504, "This payment is taking longer than usual. It will show as paid once Fiber confirms it.");
      }
      await sleep(10);
      payment = await payer.getPayment(paymentHash);
    }
    if (payment.status !== "Success") throw new Error(payment.failed_error || `Payment ${payment.status}`);
    settle(id, payment, Math.max(1, Math.round(performance.now() - started)));
    // What the payer has left once the balances catch up, kept for the receipt.
    // Payments, recycles and withdrawals go out one at a time, so the balance
    // read here is the one right after this payment.
    const after = before ? await balanceAtMost(asset, before.payerBalance - amount) : null;
    if (after) db.prepare(`UPDATE payouts SET balance_after = ? WHERE id = ?`).run(after.payerBalance, id);
    return getPayout(id);
  } catch (err) {
    if (err.status === 504) throw err;
    // The raw error is kept for us; the visitor gets it in plain words.
    markFailed(id, err.message);
    throw plainError(err, asset);
  }
}

// Fiber reports Success a moment before the channel's balances catch up (tens
// of milliseconds on a small server). Waiting for them, for up to 2 seconds,
// means the receipt and the next payout see the balance after this one.
// Returns the channel once it has caught up, or null if it didn't in time.
async function balanceAtMost(asset, target) {
  const until = performance.now() + 2_000;
  while (performance.now() < until) {
    const channel = await channelState(asset).catch(() => null);
    if (!channel) return null;
    if (channel.payerBalance <= target) return channel;
    await sleep(20);
  }
  return null;
}

// A payout that didn't go through. A report on a sample test has no founder
// to approve it again, so it would be stuck as waiting, and its tester could
// never send another. It's dropped instead, and they can send it again. The
// failed payout stays, unlinked from it, as a record.
function markFailed(id, error) {
  db.prepare(`UPDATE payouts SET status = 'failed', error = ? WHERE id = ?`).run(String(error), id);
  const reportId = getPayout(id)?.report_id;
  const onSample =
    reportId &&
    db
      .prepare(
        `SELECT 1 FROM reports r JOIN tests t ON t.id = r.test_id
         WHERE r.id = ? AND r.status = 'waiting' AND t.is_sample = 1`,
      )
      .get(reportId);
  if (!onSample) return;
  db.prepare(`UPDATE payouts SET report_id = NULL WHERE report_id = ?`).run(reportId);
  db.prepare(`DELETE FROM reports WHERE id = ?`).run(reportId);
}

// Told about each payout once it settles (withdrawals.js sends it on to a
// tester's saved node). A listener runs while the payout still holds the
// payment queue, so it may add to the queue but must not wait on it.
const paidListeners = [];
export const onPaid = (listener) => paidListeners.push(listener);

function settle(id, payment, settleMs) {
  db.prepare(`UPDATE payouts SET status = 'paid', fee = ?, settle_ms = ?, settled_at = ? WHERE id = ?`).run(
    Number(big(payment.fee)),
    settleMs,
    now(),
    id,
  );
  const payout = getPayout(id);
  if (payout.report_id) db.prepare(`UPDATE reports SET status = 'paid' WHERE id = ?`).run(payout.report_id);
  for (const listener of paidListeners) {
    try {
      listener(payout);
    } catch (err) {
      console.warn(`After payout ${id}: ${err.message}`);
    }
  }
}

// Checks a pending payment every 5 s until Fiber reports Success or Failed.
// If Fiber has no record of it 15 minutes on, it never went out.
function watch(id) {
  const timer = setInterval(async () => {
    const p = getPayout(id);
    if (!p || p.status !== "pending") return clearInterval(timer);
    const payment = await payer.getPayment(p.payment_hash).catch(() => null);
    if (payment?.status === "Success") {
      settle(id, payment, now() - p.created_at);
    } else if (payment?.status === "Failed" || (!payment && now() - p.created_at > 15 * 60_000)) {
      markFailed(id, payment?.failed_error || (payment ? "Payment Failed" : "Fiber has no record of this payment."));
    } else return;
    clearInterval(timer);
  }, 5_000);
  timer.unref();
}

// After a restart: payments that were sent but never confirmed are watched
// again, and ones stopped before they reached Fiber are marked failed.
for (const p of db.prepare(`SELECT id, payment_hash FROM payouts WHERE status = 'pending'`).all()) {
  if (p.payment_hash) watch(p.id);
  else markFailed(p.id, "Stopped before the payment was sent.");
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

// ---------- recycling demo payouts ----------
//
// Demo payouts (the home page's sample report, the sample founder page) go to
// made-up testers whose ids start with "sample-", so that money is owed to
// nobody. Once the wallet node holds `recycleAt` more than it owes real
// people, it pays the extra back to the payer node over the same channel, so
// demos never run the payout channel dry. Real visitors' earnings stay put.

export function recycle(asset) {
  return serial(async () => {
    // A withdrawal in flight holds back more than its final fee, so the sums
    // are only exact once it settles.
    if (db.prepare(`SELECT 1 FROM withdrawals WHERE asset = ? AND status = 'pending'`).get(asset)) return null;
    const channel = await channelState(asset).catch(() => null);
    if (channel?.state !== "ChannelReady") return null;
    const spare = channel.walletBalance - owedToPeople(asset);
    if (spare < Number(ASSETS[asset].recycleAt)) return null;

    const id = randomUUID();
    db.prepare(`INSERT INTO recycles (id, asset, amount, status, created_at) VALUES (?, ?, ?, 'pending', ?)`).run(
      id,
      asset,
      spare,
      now(),
    );
    try {
      const udt = ASSETS[asset].udtScript;
      const { invoice_address: invoice, invoice: parsed } = await payer.newInvoice({
        amount: hex(spare),
        currency: CURRENCY,
        description: "Two Cents: demo payouts back to the payer",
        expiry: hex(600),
        ...(udt && { udt_type_script: udt }),
      });
      const paymentHash = parsed.data.payment_hash;
      const started = performance.now();
      let payment = await wallet.sendPayment({ invoice });
      while (payment.status === "Created" || payment.status === "Inflight") {
        if (performance.now() - started > SETTLE_WAIT_MS) throw new Error(`Did not settle within ${SETTLE_WAIT_MS / 1000} seconds.`);
        await sleep(10);
        payment = await wallet.getPayment(paymentHash);
      }
      if (payment.status !== "Success") throw new Error(payment.failed_error || `Payment ${payment.status}`);
      const settleMs = Math.max(1, Math.round(performance.now() - started));
      db.prepare(`UPDATE recycles SET status = 'paid', payment_hash = ?, fee = ?, settle_ms = ? WHERE id = ?`).run(
        paymentHash,
        Number(big(payment.fee)),
        settleMs,
        id,
      );
      console.log(`Recycled ${spare / 1e8} ${asset} of demo payouts to the payer node in ${settleMs} ms.`);
      return db.prepare(`SELECT * FROM recycles WHERE id = ?`).get(id);
    } catch (err) {
      db.prepare(`UPDATE recycles SET status = 'failed', error = ? WHERE id = ?`).run(String(err.message), id);
      console.warn(`Recycling ${asset} demo payouts failed: ${err.message}`);
      return null;
    }
  });
}

// Checked shortly after start, then every 5 minutes, for every currency with a channel.
const recycleAll = () => Object.keys(ASSETS).forEach((asset) => recycle(asset));
setTimeout(recycleAll, 5_000).unref();
setInterval(recycleAll, 5 * 60_000).unref();
