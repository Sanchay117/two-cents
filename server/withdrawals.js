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
//
// Or a tester saves their node's ID once, and Two Cents sends each payout on
// to it by itself (forward(), at the bottom of this file).
import { randomUUID } from "node:crypto";
import { ASSETS, CURRENCY, PAYOUT_ASSET, SETTLE_WAIT_MS } from "./config.js";
import { balanceOf, db, now } from "./db.js";
import { big, hex, invoiceAttr, scriptMolecule } from "./fiber.js";
import { onPaid, payer, serial, wallet } from "./payouts.js";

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
  if (!w) return null;
  return {
    id: w.id,
    // "invoice": the tester pasted one. "auto": Two Cents sent it to their saved node.
    kind: w.kind,
    payoutId: w.payout_id,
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

// ---------- straight to the tester's own node ----------
//
// A tester saves their node's ID: its public key, which node_info shows as
// "pubkey". Two Cents asks Fiber to plan a payment there first (a dry run),
// then sends what they hold, and each payout after it, as a keysend payment.
// A keysend payment is addressed to the node itself, so the tester doesn't
// make an invoice each time; their node accepts it as it is.
//
//   wallet node -> payer node -> CkbaNode-1 (public) -> ... -> their node
//
// Each one takes everything they hold in that currency, less the 0.5% fee cap
// held back while it travels. What the cap didn't need goes with the next.

const PUBKEY = /^0[23][0-9a-f]{64}$/;

export const savedNode = (personId) =>
  db.prepare(`SELECT node_pubkey FROM people WHERE id = ?`).get(personId)?.node_pubkey || null;

// Saving asks Fiber to plan a route, so it's limited like withdrawing is.
const saves = new Map();
function allowSave(personId) {
  const t = now();
  const hits = (saves.get(personId) || []).filter((h) => t - h < 3_600_000);
  if (hits.length >= 30) return false;
  hits.push(t);
  saves.set(personId, hits);
  return true;
}

export async function saveNode(personId, pasted) {
  // Copied from node_info's output it can come with quotes, a line break or
  // 0x in front.
  const pubkey = String(pasted ?? "")
    .replace(/[\s"']/g, "")
    .toLowerCase()
    .replace(/^0x/, "");
  if (!pubkey) throw refuse(400, "Paste your node's ID first: the pubkey that node_info shows.");
  if (!PUBKEY.test(pubkey)) {
    throw refuse(400, "That isn't a Fiber node ID. It's the pubkey that node_info shows: 66 characters of 0 to 9 and a to f, starting with 02 or 03.");
  }
  if ((await ourNodes()).includes(pubkey)) throw refuse(400, "That's one of Two Cents' own nodes. Paste your node's ID.");
  if (!allowSave(personId)) throw refuse(429, "That's a lot of checks at once. Try again in a while.");

  // Planned for what they hold now, or a sample test's reward if that's more.
  const asset = PAYOUT_ASSET;
  const amount = Math.max(maxWithdrawal(balanceOf(personId, asset)), Number(ASSETS[asset].sample));
  const udt = ASSETS[asset].udtScript;
  try {
    await wallet.sendPayment({
      target_pubkey: pubkey,
      amount: hex(amount),
      keysend: true,
      max_fee_amount: hex(feeCap(amount)),
      dry_run: true,
      ...(udt && { udt_type_script: udt }),
    });
  } catch (err) {
    if (/fetch failed|ECONNREFUSED/.test(String(err.cause || err.message))) throw err;
    if (/max outbound liquidity/i.test(err.message)) {
      throw refuse(503, "Two Cents' route out is short of funds right now, so it can't send to your node. Try again later.");
    }
    if (/no path found|Failed to build route/i.test(err.message)) {
      throw refuse(
        422,
        `Fiber couldn't find a way to that node for ${show(amount, asset)}. It needs a public channel with room to receive that much, for example one with CkbaNode-1 or CkbaNode-2.`,
      );
    }
    throw refuse(502, `Fiber couldn't plan a payment to that node. It said: ${String(err.message).replace(/^send_payment:\s*/, "")}`);
  }
  db.prepare(`UPDATE people SET node_pubkey = ? WHERE id = ?`).run(pubkey, personId);
  // What they hold goes now. Payouts go as they settle (see onPaid below).
  for (const held of Object.keys(ASSETS)) {
    if (balanceOf(personId, held) > 0) forward(personId, held).catch(() => {});
  }
  return { pubkey };
}

export function forgetNode(personId) {
  db.prepare(`UPDATE people SET node_pubkey = NULL WHERE id = ?`).run(personId);
}

// Sends everything a person holds in one currency to their saved node. It goes
// through the payment queue like everything else, and never throws: if it
// fails, the money stays in their balance and goes with the next payout.
export function forward(personId, asset, payoutId = null) {
  return serial(async () => {
    const pubkey = savedNode(personId);
    if (!pubkey) return null;
    const amount = maxWithdrawal(balanceOf(personId, asset));
    if (amount <= 0) return null;
    const cap = feeCap(amount);
    const id = randomUUID();
    // Fiber makes up a keysend payment's hash, so the row holds a stand-in
    // until it answers. It's pending, so its amount is held back meanwhile.
    // If the server stops in the moment between sending and saving the hash,
    // nobody can look the payment up: 15 minutes later watch() counts it as
    // failed and the amount is back in the balance, even if it went out.
    db.prepare(
      `INSERT INTO withdrawals (id, person_id, asset, amount, fee_cap, invoice, payment_hash, payee, status, created_at, kind, payout_id)
       VALUES (?, ?, ?, ?, ?, '', ?, ?, 'pending', ?, 'auto', ?)`,
    ).run(id, personId, asset, amount, cap, `keysend:${id}`, pubkey, now(), payoutId);

    try {
      const udt = ASSETS[asset].udtScript;
      const started = performance.now();
      let payment = await wallet.sendPayment({
        target_pubkey: pubkey,
        amount: hex(amount),
        keysend: true,
        max_fee_amount: hex(cap),
        ...(udt && { udt_type_script: udt }),
      });
      db.prepare(`UPDATE withdrawals SET payment_hash = ? WHERE id = ?`).run(payment.payment_hash, id);
      while (payment.status === "Created" || payment.status === "Inflight") {
        if (performance.now() - started > SETTLE_WAIT_MS) {
          // Slow isn't failed: it stays pending until Fiber says how it ended.
          watch(id);
          return getWithdrawal(id);
        }
        await sleep(25);
        payment = await wallet.getPayment(payment.payment_hash);
      }
      if (payment.status !== "Success") throw new Error(payment.failed_error || `Payment ${payment.status}`);
      settle(id, payment, Math.max(1, Math.round(performance.now() - started)));
      return getWithdrawal(id);
    } catch (err) {
      db.prepare(`UPDATE withdrawals SET status = 'failed', error = ? WHERE id = ?`).run(String(err.message), id);
      console.warn(`Sending ${show(amount, asset)} on to node ${pubkey.slice(0, 10)}… failed: ${err.message}`);
      return null;
    }
  });
}

// Every payout to a real person goes on to their node, if they saved one.
// Payouts to the made-up sample testers are owed to nobody.
onPaid((payout) => {
  if (payout.tester_id.startsWith("sample-")) return;
  forward(payout.tester_id, payout.asset, payout.id).catch(() => {});
});

// Why the last payout couldn't go on to their node, if it couldn't.
export function forwardError(personId) {
  if (!savedNode(personId)) return null;
  const last = db
    .prepare(`SELECT * FROM withdrawals WHERE person_id = ? AND kind = 'auto' ORDER BY created_at DESC, rowid DESC LIMIT 1`)
    .get(personId);
  if (last?.status !== "failed") return null;
  const raw = String(last.error);
  const why = /no path found|Failed to build route/i.test(raw)
    ? `Fiber couldn't find a way to your node for ${show(last.amount, last.asset)}. It needs a public channel with room to receive that much.`
    : /max outbound liquidity/i.test(raw)
      ? "Two Cents' route out was short of funds."
      : `Fiber said: ${raw.replace(/^send_payment:\s*/, "")}`;
  return `The last payment to your node didn't go through. ${why} The money is still in your balance, and goes with your next payout.`;
}

// The payment that sent a payout on to the tester's node, for its receipt.
export const forwardFor = (payoutId) =>
  publicWithdrawal(
    db.prepare(`SELECT * FROM withdrawals WHERE payout_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(payoutId),
  );
