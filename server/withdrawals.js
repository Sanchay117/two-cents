// Withdrawing to your own Fiber node.
//
// A tester's earnings sit in Two Cents' wallet node. To take them out, the
// tester makes an invoice on their own Fiber testnet node and pastes it on
// /wallet. The wallet node pays it across the network:
//
//   wallet node -> payer node -> CkbaNode-1 (public) -> ... -> their node
//
// Their node needs a channel with room to receive the amount, for example
// one with CkbaNode-1 or CkbaNode-2, the public nodes in Fiber's docs.
import { randomUUID } from "node:crypto";
import { ASSETS, CURRENCY, SETTLE_WAIT_MS } from "./config.js";
import { balanceOf, db, now } from "./db.js";
import { big, hex, invoiceAttr, scriptMolecule } from "./fiber.js";
import { payer, serial, wallet } from "./payouts.js";

const refuse = (status, message) => Object.assign(new Error(message), { status });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const show = (units, asset) =>
  `${(Number(units) / 1e8).toLocaleString("en-US", { maximumFractionDigits: 8 })} ${asset}`;

// Fiber's own default cap on routing fees is 0.5% of the amount (max_fee_rate
// 5 per thousand). The same cap is held back from the balance while a
// withdrawal is in flight; the tester pays only what the fees come to.
const feeCap = (amount) => Math.ceil((amount * 5) / 1000);

// Two Cents' own nodes, which a tester's invoice can't come from.
let ours;
const ourNodes = async () => (ours ??= (await Promise.all([payer.nodeInfo(), wallet.nodeInfo()])).map((n) => n.pubkey));

// Everything that has to be true before any money moves. Run again inside the
// queue just before paying, so two withdrawals can't both spend one balance.
async function check(personId, pasted) {
  // Some wallets prefix invoices with a scheme, like "fiber:".
  const invoice = String(pasted ?? "").trim().replace(/^[a-z]+:(?=fib)/i, "");
  if (!invoice) throw refuse(400, "Paste an invoice from your Fiber node first.");
  if (invoice.length > 4000 || /\s/.test(invoice)) throw refuse(400, "That isn't a Fiber invoice. One is a single long word starting with fibt.");

  let parsed;
  try {
    ({ invoice: parsed } = await wallet.parseInvoice(invoice));
  } catch (err) {
    if (/fetch failed|ECONNREFUSED/.test(String(err.cause || err.message))) throw err;
    throw refuse(400, "That isn't a Fiber invoice Two Cents can read. Copy the whole invoice address; on testnet it starts with fibt.");
  }
  if (parsed.currency !== CURRENCY) {
    throw refuse(
      400,
      parsed.currency === "Fibb"
        ? "That invoice is for Fiber's main network. Two Cents pays on testnet, so make the invoice on a testnet node."
        : "That invoice isn't for Fiber testnet. Make it on a testnet node.",
    );
  }
  if (!parsed.amount || big(parsed.amount) === 0n) {
    throw refuse(400, "That invoice has no amount. Make one for the amount you want to withdraw.");
  }
  const udt = invoiceAttr(parsed, "udt_script");
  const asset = udt
    ? Object.keys(ASSETS).find((k) => ASSETS[k].udtScript && scriptMolecule(ASSETS[k].udtScript) === udt)
    : "CKB";
  if (!asset) throw refuse(400, "That invoice asks for a token Two Cents doesn't pay in. Make it in CKB.");

  const expiry = invoiceAttr(parsed, "expiry_time");
  if (expiry !== undefined && Number(big(parsed.data.timestamp)) + Number(big(expiry)) * 1000 < now()) {
    throw refuse(400, "That invoice has expired. Make a new one.");
  }
  const payee = invoiceAttr(parsed, "payee_public_key") || null;
  if (payee && (await ourNodes()).includes(payee)) {
    throw refuse(400, "That invoice was made by one of Two Cents' own nodes. Make it on your node.");
  }
  const paymentHash = parsed.data.payment_hash;
  const earlier = db.prepare(`SELECT status FROM withdrawals WHERE payment_hash = ? AND status != 'failed'`).get(paymentHash);
  if (earlier) {
    throw refuse(409, earlier.status === "paid" ? "That invoice has already been paid." : "That invoice is being paid right now.");
  }

  // No minimum: fees are a share of the amount, so what's left after one
  // withdrawal can always go out in the next.
  const amount = Number(big(parsed.amount));
  const cap = feeCap(amount);
  const balance = balanceOf(personId, asset);
  if (balance <= 0) throw refuse(400, `You have no ${asset} to withdraw. Make the invoice in a currency you've been paid in.`);
  if (amount + cap > balance) {
    throw refuse(
      400,
      `You have ${show(balance, asset)}. This invoice asks for ${show(amount, asset)}, and up to ${show(cap, asset)} more can go on routing fees, so make it for ${show(Math.max(0, maxWithdrawal(balance)), asset)} or less.`,
    );
  }
  return { invoice, amount, asset, payee, paymentHash, cap, balance };
}

// The most someone with `balance` can withdraw once the fee cap is held back.
export const maxWithdrawal = (balance) => Math.floor((balance * 1000) / 1005);

// Fiber's errors, in plain words. "Nothing left your balance" is true for
// every failure: a failed payment's hold is released.
function plainError(err, c) {
  const raw = String(err.message);
  // The wallet node's own channel is short: Two Cents' problem, not the tester's.
  if (/max outbound liquidity/i.test(raw)) {
    return refuse(503, "Two Cents' route out is short of funds right now, so this can't be sent. Nothing left your balance.");
  }
  if (/no path found|Failed to build route/i.test(raw)) {
    return refuse(
      422,
      `Fiber couldn't find a way to your node for ${show(c.amount, c.asset)}. Your node needs a public channel with room to receive that much, for example one with CkbaNode-1 or CkbaNode-2. Nothing left your balance.`,
    );
  }
  if (/expired/i.test(raw)) return refuse(400, "That invoice expired before it was paid. Make a new one. Nothing left your balance.");
  return refuse(502, `The withdrawal didn't go through, and nothing left your balance. Fiber said: ${raw.replace(/^send_payment:\s*/, "")}`);
}

// What withdrawing this invoice would do, without sending anything. Fiber
// plans the route (dry_run) and says what the fees would be today.
export async function previewWithdrawal(personId, pasted) {
  const c = await check(personId, pasted);
  let plan;
  try {
    plan = await wallet.sendPayment({ invoice: c.invoice, max_fee_amount: hex(c.cap), dry_run: true });
  } catch (err) {
    if (/fetch failed|ECONNREFUSED/.test(String(err.cause || err.message))) throw err;
    throw plainError(err, c);
  }
  const fee = Number(big(plan.fee));
  return {
    amount: c.amount,
    asset: c.asset,
    payee: c.payee,
    fee,
    feeCap: c.cap,
    balance: c.balance,
    balanceAfter: c.balance - c.amount - fee,
  };
}

// Each withdrawal is a payment across the public network, sent through the
// same queue as payouts, so one person can't send a burst of them.
const recent = new Map();
function allowWithdrawal(personId) {
  const t = now();
  const hits = (recent.get(personId) || []).filter((h) => t - h < 3_600_000);
  if ((hits.length && t - hits.at(-1) < 5_000) || hits.length >= 20) return false;
  hits.push(t);
  recent.set(personId, hits);
  return true;
}

export function withdraw(personId, pasted) {
  if (!allowWithdrawal(personId)) {
    return Promise.reject(refuse(429, "That's a lot of withdrawals at once. Wait a few seconds and try again."));
  }
  return serial(async () => {
    const c = await check(personId, pasted);
    const id = randomUUID();
    db.prepare(
      `INSERT INTO withdrawals (id, person_id, asset, amount, fee_cap, invoice, payment_hash, payee, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).run(id, personId, c.asset, c.amount, c.cap, c.invoice, c.paymentHash, c.payee, now());

    try {
      const started = performance.now();
      let payment = await wallet.sendPayment({ invoice: c.invoice, max_fee_amount: hex(c.cap) });
      while (payment.status === "Created" || payment.status === "Inflight") {
        if (performance.now() - started > SETTLE_WAIT_MS) {
          // Slow isn't failed. It stays pending, its amount held back, until Fiber says how it ended.
          watch(id);
          throw refuse(504, "Your withdrawal is taking longer than usual. It will show as sent once Fiber confirms it.");
        }
        await sleep(25);
        payment = await wallet.getPayment(c.paymentHash);
      }
      if (payment.status !== "Success") throw new Error(payment.failed_error || `Payment ${payment.status}`);
      settle(id, payment, Math.max(1, Math.round(performance.now() - started)));
      return getWithdrawal(id);
    } catch (err) {
      if (err.status === 504) throw err;
      db.prepare(`UPDATE withdrawals SET status = 'failed', error = ? WHERE id = ?`).run(String(err.message), id);
      throw plainError(err, c);
    }
  });
}

function settle(id, payment, settleMs) {
  db.prepare(`UPDATE withdrawals SET status = 'paid', fee = ?, settle_ms = ?, settled_at = ? WHERE id = ?`).run(
    Number(big(payment.fee)),
    settleMs,
    now(),
    id,
  );
}

// Checks a slow withdrawal every 5 s until Fiber reports Success or Failed.
function watch(id) {
  const timer = setInterval(async () => {
    const w = getWithdrawal(id);
    if (!w || w.status !== "pending") return clearInterval(timer);
    const payment = await wallet.getPayment(w.payment_hash).catch(() => null);
    if (payment?.status === "Success") {
      settle(id, payment, now() - w.created_at);
    } else if (payment?.status === "Failed" || (!payment && now() - w.created_at > 15 * 60_000)) {
      const error = payment?.failed_error || (payment ? "Payment Failed" : "Fiber has no record of this payment.");
      db.prepare(`UPDATE withdrawals SET status = 'failed', error = ? WHERE id = ?`).run(String(error), id);
    } else return;
    clearInterval(timer);
  }, 5_000);
  timer.unref();
}

// After a restart, withdrawals still in flight are watched again.
for (const w of db.prepare(`SELECT id FROM withdrawals WHERE status = 'pending'`).all()) watch(w.id);

export function getWithdrawal(id) {
  return db.prepare(`SELECT * FROM withdrawals WHERE id = ?`).get(id);
}

export function publicWithdrawal(w) {
  return {
    id: w.id,
    amount: w.amount,
    asset: w.asset,
    fee: w.fee,
    feeCap: w.fee_cap,
    payee: w.payee,
    paymentHash: w.payment_hash,
    status: w.status,
    settleMs: w.settle_ms,
    createdAt: w.created_at,
    settledAt: w.settled_at,
  };
}
