// End-to-end checks of the rules that move money:
//
//   npm test
//
// Each check runs the real server (server/index.js) with its own database,
// against a fake pair of Fiber nodes defined below. The fake keeps one CKB
// channel between the payer and wallet nodes and moves money across it the
// way fnn does, so balances and recycling can be checked to the shannon. No
// real nodes, funding or network are needed.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CKB = 100_000_000; // shannons
const hex = (n) => `0x${BigInt(n).toString(16)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- a fake pair of Fiber nodes ----------
//
// Answers the JSON-RPC calls Two Cents makes, at /payer and /wallet. Invoices
// made with testerInvoice() stand for ones from a tester's own node; paying
// one costs 0.1% in routing fees, like the public hops on the way out.
// nextPayment({ slow: ms }) or nextPayment({ fail: "why" }) sets how the next
// payment goes (with both, it fails after ms); otherwise it settles at once.
// With { lag: ms } it reports Success at once but moves the channel's balances
// ms later, as a real node on a small server does.
function fakeFiber() {
  const pubkeys = { payer: `02${"a".repeat(64)}`, wallet: `03${"b".repeat(64)}`, tester: `02${"c".repeat(64)}` };
  const channel = { payer: 2_000 * CKB, wallet: 0 }; // the two sides of the channel
  const invoices = new Map(); // invoice address -> { node, amount, parsed }
  const payments = new Map(); // payment hash -> what get_payment returns
  const plans = []; // how the next payments go
  const sent = []; // every payment that settled: { from, to, amount, fee }

  function newInvoice(node, { amount, currency = "Fibt", timestamp = Date.now(), expiry = 3600, payee = pubkeys[node] }) {
    const paymentHash = `0x${randomBytes(32).toString("hex")}`;
    const address = `${currency.toLowerCase()}1${paymentHash.slice(2)}`;
    const parsed = {
      currency,
      amount: hex(amount),
      data: {
        timestamp: hex(timestamp),
        payment_hash: paymentHash,
        attrs: [{ expiry_time: hex(expiry) }, { payee_public_key: payee }],
      },
    };
    invoices.set(address, { node, amount, parsed });
    return { invoice_address: address, invoice: parsed };
  }

  // An invoice says who gets paid and how much. A keysend payment says it
  // itself, with the receiving node's pubkey and an amount, and Fiber makes up
  // its payment hash. Only the nodes in `pubkeys` can be reached.
  function sendPayment(from, { invoice, keysend = false, target_pubkey: target, amount: keysendAmount, dry_run: dryRun, max_fee_amount: maxFee }) {
    let to, amount, hash;
    if (keysend) {
      to = Object.keys(pubkeys).find((node) => pubkeys[node] === target);
      if (!to || to === from) throw new Error("Failed to build route: no path found");
      amount = Number(BigInt(keysendAmount));
      hash = `0x${randomBytes(32).toString("hex")}`;
    } else {
      const inv = invoices.get(invoice);
      if (!inv) throw new Error("Invalid invoice");
      ({ node: to, amount } = inv);
      hash = inv.parsed.data.payment_hash;
    }
    const fee = to === "tester" ? Math.ceil(amount / 1000) : 0;
    if (maxFee !== undefined && fee > Number(BigInt(maxFee))) throw new Error("Failed to build route: fee over max_fee_amount");
    if (channel[from] < amount + fee) {
      throw new Error(`Failed to build route: max outbound liquidity ${channel[from]} is insufficient`);
    }
    if (dryRun) return { payment_hash: hash, status: "Created", fee: hex(fee) };

    const payment = { payment_hash: hash, status: "Inflight", fee: hex(fee) };
    payments.set(hash, payment);
    const settle = () => {
      // Whichever node pays, the other side of the channel between them gains it.
      const move = () => {
        channel[from] -= amount + fee;
        channel[from === "payer" ? "wallet" : "payer"] += amount + fee;
      };
      if (plan.lag) setTimeout(move, plan.lag);
      else move();
      payment.status = "Success";
      sent.push({ from, to, amount, fee, keysend });
    };
    const plan = plans.shift() || {};
    const finish = plan.fail ? () => Object.assign(payment, { status: "Failed", failed_error: plan.fail }) : settle;
    if (plan.slow) setTimeout(finish, plan.slow);
    else finish();
    return { ...payment };
  }

  const methods = {
    node_info: (node) => ({ pubkey: pubkeys[node], version: "fake" }),
    new_invoice: (node, p) => newInvoice(node, { amount: Number(BigInt(p.amount)), currency: p.currency }),
    parse_invoice: (node, p) => {
      const inv = invoices.get(p.invoice);
      if (!inv) throw new Error("Invalid invoice");
      return { invoice: inv.parsed };
    },
    send_payment: (node, p) => sendPayment(node, p),
    get_payment: (node, p) => {
      if (!payments.has(p.payment_hash)) throw new Error("Payment session not found");
      return { ...payments.get(p.payment_hash) };
    },
    list_channels: () => ({
      channels: [
        {
          channel_id: `0x${"d".repeat(64)}`,
          state: { state_name: "ChannelReady" },
          channel_outpoint: `0x${"e".repeat(64)}00000000`,
          local_balance: hex(channel.payer),
          remote_balance: hex(channel.wallet),
          is_public: false,
          funding_udt_type_script: null,
        },
      ],
    }),
  };

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const { id, method, params } = JSON.parse(Buffer.concat(chunks).toString());
    let reply;
    try {
      if (!methods[method]) throw new Error(`The fake has no ${method}`);
      reply = { jsonrpc: "2.0", id, result: methods[method](req.url.slice(1), params[0] || {}) };
    } catch (err) {
      reply = { jsonrpc: "2.0", id, error: { code: -32000, message: err.message } };
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(reply));
  });

  return {
    pubkeys,
    channel,
    sent,
    testerInvoice: ({ amount, currency = "Fibt", payee = pubkeys.tester, expired = false }) =>
      newInvoice("tester", { amount, currency, payee, timestamp: expired ? Date.now() - 2 * 3_600_000 : Date.now() })
        .invoice_address,
    nextPayment: (plan) => plans.push(plan),
    listen: () =>
      new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`))),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// ---------- the app, started for real ----------

const running = [];
after(async () => {
  for (const app of running) await app.stop();
});

const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

async function startApp(env = {}) {
  const fiber = fakeFiber();
  const fiberUrl = await fiber.listen();
  const port = await freePort();
  const dataDir = mkdtempSync(join(tmpdir(), "two-cents-test-"));
  const dbPath = join(dataDir, "two-cents.db");
  const child = spawn(process.execPath, ["server/index.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: `${dataDir}/`,
      DB_PATH: dbPath,
      FIBER_PAYER_RPC: `${fiberUrl}/payer`,
      FIBER_WALLET_RPC: `${fiberUrl}/wallet`,
      // As if behind our proxy, so each test visitor can come from its own address.
      TRUST_PROXY: "1",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));

  const base = `http://127.0.0.1:${port}`;
  for (let tries = 0; !(await fetch(`${base}/favicon.svg`).then((r) => r.ok, () => false)); tries++) {
    if (tries > 200 || child.exitCode !== null) throw new Error(`The app didn't start:\n${log}`);
    await sleep(25);
  }

  let visitors = 0;
  const app = {
    base,
    fiber,
    dbPath,
    // A browser with its own cookie, coming from its own address.
    visitor: (options) => {
      const n = ++visitors;
      return visitor(base, `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`, options);
    },
    stop: async () => {
      if (child.exitCode === null) {
        child.kill();
        await new Promise((resolve) => child.once("exit", resolve));
      }
      await fiber.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
  running.push(app);
  return app;
}

// Most checks share one app; the ones that need their own settings start their own.
let sharedApp;
const shared = async () => (sharedApp ??= await startApp());

function visitor(base, ip, { https = false } = {}) {
  let cookie = "";
  async function call(method, path, body, headers = {}) {
    const all = {
      "x-forwarded-for": ip,
      "x-forwarded-proto": https ? "https" : undefined,
      cookie: cookie || undefined,
      "content-type": body ? "application/json" : undefined,
      // A browser says which site sent a POST.
      origin: body ? (https ? base.replace("http:", "https:") : base) : undefined,
      ...headers,
    };
    const res = await fetch(`${base}${path}`, {
      method,
      headers: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)),
      body: body ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    return { status: res.status, body: await res.json().catch(() => null), setCookie };
  }
  return {
    ip,
    get cookie() {
      return cookie;
    },
    set cookie(value) {
      cookie = value;
    },
    get: (path, headers) => call("GET", path, undefined, headers),
    post: (path, body = {}, headers) => call("POST", path, body, headers),
  };
}

// ---------- shared steps ----------

const TEST = {
  appName: "Probe app",
  appUrl: "https://example.org",
  pitch: "A small app to try.",
  tasks: ["Open the app", "Find the menu", "Sign out again"],
  reward: 5,
  slots: 3,
};
const REPORT = {
  answers: ["Opened it", "Found it", "Signed out"],
  confusion: "The menu icon looks like a search box.",
  device: "test",
};

async function postTest(founder, fields = {}) {
  const r = await founder.post("/api/tests", { ...TEST, ...fields });
  assert.equal(r.status, 200, r.body?.error);
  return r.body.id;
}

const sendReport = (tester, testId) => tester.post(`/api/tests/${testId}/report`, REPORT);

const balance = async (v) => (await v.get("/api/wallet")).body.balances.CKB ?? 0;

async function waitFor(check, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(100);
  }
  assert.fail(`Still not true after ${ms} ms`);
}

test("Reports lists my tests, counts only incoming reviews and keeps the answers private", async () => {
  const app = await startApp();
  const founder = app.visitor();
  const other = app.visitor();
  const tester = app.visitor();
  const posted = async (v) => (await v.get("/api/me")).body.postedTests;
  const page = await fetch(`${app.base}/reports`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /href="\/reports"/);
  const id = await postTest(founder, { slots: 2 });
  const empty = await postTest(founder, { appName: "No reports yet" });
  const theirs = await postTest(other);
  await sendReport(founder, theirs);
  const first = (await sendReport(tester, id)).body;
  const second = (await sendReport(other, id)).body;
  const counts = async () => (await posted(founder)).map((t) => [t.id, t.reports, t.waiting, t.paid]);
  assert.deepEqual(await counts(), [[id, 2, 2, 0], [empty, 0, 0, 0]]);
  assert.deepEqual(await posted(tester), []);
  assert.deepEqual((await posted(other)).map((t) => t.id), [theirs]);
  assert.equal((await other.get(`/api/tests/${id}`)).body.reports, undefined);
  assert.equal((await founder.get(`/api/tests/${id}`)).body.reports.length, 2);
  assert.equal((await other.post(`/api/reports/${first.id}/approve`)).status, 403);
  assert.equal((await founder.post(`/api/reports/${first.id}/decline`)).status, 200);
  assert.deepEqual((await counts())[0], [id, 2, 1, 0]);
  assert.equal((await founder.post(`/api/reports/${second.id}/approve`)).status, 200);
  assert.deepEqual((await counts()).find(([key]) => key === id), [id, 2, 0, 1]);
});

// ---------- payouts ----------

test("the overview takes the median, fastest and slowest of successful payout times, including demos", async (t) => {
  const app = await startApp();
  const viewer = app.visitor();
  const overview = async () => (await viewer.get("/api/overview")).body;
  // Fixed times keep the median independent of how fast the fake nodes run.
  const db = new DatabaseSync(app.dbPath);
  t.after(() => db.close());
  const add = db.prepare(
    `INSERT INTO payouts (id, tester_id, amount, status, settle_ms, is_demo, created_at)
     VALUES (?, 'sample-tester', ?, ?, ?, ?, ?)`,
  );
  const none = await overview();
  assert.equal(none.medianMs, null);
  assert.equal(none.fastestMs, null);
  assert.equal(none.slowestMs, null);
  assert.equal(none.timesSince, null);
  add.run("first", CKB, "paid", 64, 1, 1);
  assert.equal((await overview()).medianMs, 64);
  add.run("second", CKB, "paid", 51, 0, 2);
  assert.equal((await overview()).medianMs, 57.5);
  add.run("slow", CKB, "paid", 2122, 1, 3);
  add.run("failed", CKB, "failed", 1, 0, 4);
  add.run("pending", CKB, "pending", null, 0, 5);
  const result = await overview();
  assert.equal(result.medianMs, 64);
  assert.equal(result.timedPayouts, 3);
  assert.equal(result.payouts, 3);
  assert.equal(result.realPayouts, 1);
  assert.equal(result.demoPayouts, 2);
  assert.equal(result.recent.find((p) => p.id === "slow").settleMs, 2122);
  // The failed payout's 1 ms and the pending one don't count.
  assert.equal(result.fastestMs, 51);
  assert.equal(result.slowestMs, 2122);
  add.run("untimed", CKB, "paid", null, 1, 6);
  add.run("fourth", CKB, "paid", 22, 0, 7);
  const even = await overview();
  assert.equal(even.timedPayouts, 4);
  assert.equal(even.demoPayouts, 3);
  assert.equal(even.medianMs, 57.5);
  assert.equal(even.fastestMs, 22);
  assert.equal(even.slowestMs, 2122);
});

test("with TIMES_SINCE set, payout times count only payouts from then on", async (t) => {
  // The live site's first payouts ran on a laptop, faster than its server has been.
  const app = await startApp({ TIMES_SINCE: "2026-12-09T13:34:00Z" });
  const viewer = app.visitor();
  const db = new DatabaseSync(app.dbPath);
  t.after(() => db.close());
  const add = db.prepare(
    `INSERT INTO payouts (id, tester_id, amount, status, settle_ms, is_demo, created_at)
     VALUES (?, 'sample-tester', ?, 'paid', ?, 1, ?)`,
  );
  const onLaptop = Date.UTC(2026, 11, 7, 9, 4);
  const onServer = Date.UTC(2026, 11, 9, 13, 34);
  add.run("laptop-fast", CKB, 16, onLaptop);
  add.run("laptop-slow", CKB, 31, onLaptop + 1);
  add.run("server-first", CKB, 35, onServer);
  add.run("server-middle", CKB, 90, onServer + 1);
  add.run("server-slow", CKB, 2122, onServer + 2);
  const o = (await viewer.get("/api/overview")).body;
  assert.equal(o.timesSince, "2026-12-09T13:34:00.000Z");
  assert.equal(o.timedPayouts, 3);
  assert.equal(o.medianMs, 90);
  assert.equal(o.fastestMs, 35);
  assert.equal(o.slowestMs, 2122);
  // Demo payouts are counted over the same stretch, so the home page's numbers add up.
  assert.equal(o.demoPayouts, 3);
  // The other numbers still count every payout.
  assert.equal(o.payouts, 5);
});

test("a receipt keeps the channel balance from right after its payment", async () => {
  const app = await startApp();
  const start = app.fiber.channel.payer;
  // Fiber says Success a moment before the balances move, as on a small server.
  app.fiber.nextPayment({ lag: 40 });
  const first = (await app.visitor().post("/api/demo/pay")).body.payout;
  const second = (await app.visitor().post("/api/demo/pay")).body.payout;
  assert.equal(first.balanceAfter, start - first.amount);
  assert.equal(second.balanceAfter, start - first.amount - second.amount);
  // The first receipt still shows what was left after it, not today's balance.
  const receipt = (await app.visitor().get(`/api/payouts/${first.id}`)).body;
  assert.equal(receipt.payout.balanceAfter, start - first.amount);
  assert.equal(receipt.channel.payerBalance, start - first.amount - second.amount);
});

test("a report is paid once, even when it's approved twice at the same moment", async () => {
  const app = await shared();
  const founder = app.visitor();
  const tester = app.visitor();
  const report = await sendReport(tester, await postTest(founder));
  assert.equal(report.status, 200, report.body?.error);

  const sentBefore = app.fiber.sent.length;
  const approvals = await Promise.all([1, 2].map(() => founder.post(`/api/reports/${report.body.id}/approve`)));
  assert.deepEqual(approvals.map((r) => r.status).sort(), [200, 409]);
  assert.equal(app.fiber.sent.length - sentBefore, 1);
  assert.equal(await balance(tester), 5 * CKB);
});

test("a failed payment leaves the report waiting, and approving it again pays it", async () => {
  const app = await shared();
  const founder = app.visitor();
  const tester = app.visitor();
  const testId = await postTest(founder);
  const report = (await sendReport(tester, testId)).body;

  app.fiber.nextPayment({ fail: "Payment failed: no route" });
  assert.notEqual((await founder.post(`/api/reports/${report.id}/approve`)).status, 200);
  assert.equal(await balance(tester), 0);
  assert.equal((await founder.get(`/api/tests/${testId}`)).body.reports[0].status, "waiting");

  assert.equal((await founder.post(`/api/reports/${report.id}/approve`)).status, 200);
  assert.equal(await balance(tester), 5 * CKB);
});

test("a payment still settling after the wait stays pending, then shows as paid", async () => {
  const app = await startApp({ SETTLE_WAIT_MS: "200" });
  const founder = app.visitor();
  const tester = app.visitor();
  const report = (await sendReport(tester, await postTest(founder))).body;

  app.fiber.nextPayment({ slow: 1_000 });
  assert.equal((await founder.post(`/api/reports/${report.id}/approve`)).status, 504);
  const again = await founder.post(`/api/reports/${report.id}/approve`);
  assert.equal(again.status, 409);
  assert.match(again.body.error, /still settling/);
  // Pending payments are checked every 5 seconds.
  await waitFor(async () => (await balance(tester)) === 5 * CKB, 8_000);
});

test("the demo button pays one address at most every few seconds", async () => {
  const app = await shared();
  const v = app.visitor();
  assert.equal((await v.post("/api/demo/pay")).status, 200);
  assert.equal((await v.post("/api/demo/pay")).status, 429);
});

test("a receipt shows the channel balance after the payout, even when Fiber updates it late", async () => {
  const app = await shared();
  app.fiber.nextPayment({ lag: 300 });
  const res = await app.visitor().post("/api/demo/pay");
  assert.equal(res.status, 200);
  assert.equal(res.body.after.payerBalance, res.body.before.payerBalance - res.body.payout.amount);
});

test("sample tests stop paying for the day after their limit, across everyone", async () => {
  const app = await startApp({ SAMPLE_PAYOUTS_PER_DAY: "2" });
  // A report whose payment failed isn't kept, so it doesn't count.
  app.fiber.nextPayment({ fail: "Payment failed: no route" });
  assert.equal((await sendReport(app.visitor(), "sample-docs")).status, 503);
  for (const testId of ["sample-docs", "sample-explorer"]) {
    const r = await sendReport(app.visitor(), testId);
    assert.equal(r.status, 200, r.body?.error);
  }
  const refused = await sendReport(app.visitor(), "sample-excalidraw");
  assert.equal(refused.status, 429);
  assert.match(refused.body.error, /at most 2 reports a day/);
  assert.equal(app.fiber.sent.length, 2);
});

// A sample test has no founder to approve a report again, so a report whose
// payment failed would be stuck: shown as waiting, with no way to resend.
test("a sample report whose payment fails isn't kept, so the tester can send it again", async () => {
  const app = await shared();
  const tester = app.visitor();
  app.fiber.nextPayment({ fail: "Payment failed: no route" });
  const failed = await sendReport(tester, "sample-explorer");
  assert.equal(failed.status, 503);
  assert.match(failed.body.error, /send it again/);
  assert.equal((await tester.get("/api/tests/sample-explorer")).body.myReport, null);
  assert.deepEqual((await tester.get("/api/wallet")).body.waiting, []);

  // The same person from another address, as one address waits 3 seconds between sample reports.
  const again = app.visitor();
  again.cookie = tester.cookie;
  const sent = await sendReport(again, "sample-explorer");
  assert.equal(sent.status, 200, sent.body?.error);
  assert.equal(sent.body.status, "paid");
  assert.equal(await balance(tester), 2 * CKB);
});

test("a sample report whose slow payment fails later is dropped too", async () => {
  const app = await startApp({ SETTLE_WAIT_MS: "200" });
  const tester = app.visitor();
  app.fiber.nextPayment({ slow: 1_000, fail: "Payment failed: no route" });
  const slow = await sendReport(tester, "sample-docs");
  assert.equal(slow.status, 200, slow.body?.error);
  assert.match(slow.body.payoutError, /longer than usual/);
  // Pending payments are checked every 5 seconds.
  await waitFor(async () => (await tester.get("/api/tests/sample-docs")).body.myReport === null, 8_000);
  const sent = await sendReport(tester, "sample-docs");
  assert.equal(sent.status, 200, sent.body?.error);
  assert.equal(await balance(tester), 2 * CKB);
});

// ---------- withdrawals ----------

test("withdrawing: refusals in plain words, then a payment whose fee comes off the balance", async () => {
  const app = await shared();
  const { fiber } = app;
  const tester = app.visitor();
  const check = (invoice) => tester.post("/api/withdraw/check", { invoice });

  assert.match((await check(fiber.testerInvoice({ amount: CKB }))).body.error, /nothing to withdraw/);
  // Sample tests pay 2 CKB as soon as the report is sent.
  assert.equal((await sendReport(tester, "sample-docs")).status, 200);
  assert.equal(await balance(tester), 2 * CKB);

  const refusals = [
    [{ amount: 2 * CKB }, /make it for 1\.99004975 CKB or less/],
    [{ amount: CKB, currency: "Fibb" }, /main network/],
    [{ amount: CKB, expired: true }, /expired/],
    [{ amount: CKB, payee: fiber.pubkeys.wallet }, /own nodes/],
  ];
  for (const [invoice, message] of refusals) {
    const r = await check(fiber.testerInvoice(invoice));
    assert.equal(r.status, 400);
    assert.match(r.body.error, message);
  }
  assert.match((await check("fibt1notreal")).body.error, /isn't a Fiber invoice Two Cents can read/);

  const invoice = fiber.testerInvoice({ amount: CKB });
  const plan = await check(invoice);
  assert.equal(plan.status, 200, plan.body?.error);
  assert.equal(plan.body.fee, CKB / 1000);
  const sent = await tester.post("/api/withdraw", { invoice });
  assert.equal(sent.status, 200, sent.body?.error);
  assert.equal(sent.body.withdrawal.status, "paid");
  assert.equal(await balance(tester), 2 * CKB - CKB - CKB / 1000);
  assert.equal((await check(invoice)).status, 409); // an invoice is paid once
});

// ---------- straight to your own node ----------

const forwards = (fiber) => fiber.sent.filter((p) => p.keysend);
// What goes to a tester's node out of `held`, once the 0.5% fee cap is held back.
const sentOn = (held) => Math.floor((held * 1000) / 1005);

test("saving your node sends what you hold to it, and each payout after that", async () => {
  const app = await shared();
  const { fiber } = app;
  const tester = app.visitor();
  const before = forwards(fiber).length;
  // 2 CKB from a sample test, held in the wallet node.
  assert.equal((await sendReport(tester, "sample-explorer")).status, 200);
  assert.equal(await balance(tester), 2 * CKB);

  const saved = await tester.post("/api/node", { pubkey: fiber.pubkeys.tester });
  assert.equal(saved.status, 200, saved.body?.error);
  assert.equal(saved.body.node.pubkey, fiber.pubkeys.tester);
  await waitFor(() => forwards(fiber).length === before + 1, 5_000);

  // A founder approves a 5 CKB report: it goes on too, with what the first fee cap didn't need.
  const founder = app.visitor();
  const report = await sendReport(tester, await postTest(founder));
  assert.equal((await founder.post(`/api/reports/${report.body.id}/approve`)).status, 200);
  await waitFor(() => forwards(fiber).length === before + 2, 5_000);

  const first = sentOn(2 * CKB);
  const left = 2 * CKB - first - Math.ceil(first / 1000);
  const second = sentOn(left + 5 * CKB);
  assert.deepEqual(
    forwards(fiber).slice(before).map(({ from, to, amount }) => ({ from, to, amount })),
    [
      { from: "wallet", to: "tester", amount: first },
      { from: "wallet", to: "tester", amount: second },
    ],
  );
  await waitFor(async () => (await tester.get("/api/wallet")).body.withdrawals.every((x) => x.status === "paid"), 5_000);
  const w = (await tester.get("/api/wallet")).body;
  assert.equal(w.node.pubkey, fiber.pubkeys.tester);
  assert.equal(w.forwardError, null);
  assert.deepEqual(w.withdrawals.map((x) => x.kind), ["auto", "auto"]);
  assert.equal(w.balances.CKB, left + 5 * CKB - second - Math.ceil(second / 1000));

  // The approved payout's receipt says where the money went next.
  const paid = w.payouts.find((p) => p.amount === 5 * CKB);
  const receipt = (await tester.get(`/api/payouts/${paid.id}`)).body.payout;
  assert.equal(receipt.forward.status, "paid");
  assert.equal(receipt.forward.payee, fiber.pubkeys.tester);
  assert.equal(receipt.forward.amount, second);
});

test("saving a node: refusals in plain words, and it can be forgotten", async () => {
  const app = await shared();
  const { fiber } = app;
  const tester = app.visitor();
  const save = (pubkey) => tester.post("/api/node", { pubkey });
  const refusals = [
    ["", 400, /Paste your node's ID/],
    ["hello", 400, /isn't a Fiber node ID/],
    [fiber.pubkeys.wallet, 400, /Two Cents' own nodes/],
    [`02${"f".repeat(64)}`, 422, /couldn't find a way to that node/],
  ];
  for (const [pubkey, status, message] of refusals) {
    const r = await save(pubkey);
    assert.equal(r.status, status, `${pubkey}: ${r.body?.error}`);
    assert.match(r.body.error, message);
  }
  assert.equal((await tester.get("/api/wallet")).body.node, null);

  // Some tools print it with 0x in front; it's the same node.
  const saved = await save(`0x${fiber.pubkeys.tester}`);
  assert.equal(saved.status, 200, saved.body?.error);
  assert.equal(saved.body.node.pubkey, fiber.pubkeys.tester);
  assert.equal((await tester.post("/api/node/forget")).status, 200);
  assert.equal((await tester.get("/api/wallet")).body.node, null);
});

test("a payout that can't reach your node stays in your balance, and forgetting the node stops sending", async () => {
  const app = await shared();
  const { fiber } = app;
  const tester = app.visitor();
  assert.equal((await tester.post("/api/node", { pubkey: fiber.pubkeys.tester })).status, 200);

  fiber.nextPayment({}); // the 2 CKB payout settles
  fiber.nextPayment({ fail: "Failed to build route: no path found" }); // sending it on doesn't
  assert.equal((await sendReport(tester, "sample-docs")).status, 200);
  await waitFor(async () => !!(await tester.get("/api/wallet")).body.forwardError, 5_000);
  const w = (await tester.get("/api/wallet")).body;
  assert.match(w.forwardError, /didn't go through\. Fiber couldn't find a way to your node/);
  assert.equal(w.balances.CKB, 2 * CKB);

  const before = forwards(fiber).length;
  assert.equal((await tester.post("/api/node/forget")).status, 200);
  const founder = app.visitor();
  const report = await sendReport(tester, await postTest(founder));
  assert.equal((await founder.post(`/api/reports/${report.body.id}/approve`)).status, 200);
  await sleep(300);
  assert.equal(forwards(fiber).length, before);
  assert.equal(await balance(tester), 7 * CKB);
});

// ---------- recycling ----------

test("recycling pays demo money back to the payer and leaves what real people earned", async () => {
  // At 1 CKB instead of 200. The first check runs 5 seconds after the start.
  const app = await startApp({ RECYCLE_AT: "1" });
  const { fiber } = app;
  // 2 CKB each to the made-up sample tester: owed to nobody.
  for (let i = 0; i < 3; i++) assert.equal((await app.visitor().post("/api/demo/pay")).status, 200);
  // 2 CKB to a real visitor: theirs.
  const tester = app.visitor();
  assert.equal((await sendReport(tester, "sample-docs")).status, 200);
  assert.equal(fiber.channel.wallet, 8 * CKB);

  await waitFor(() => fiber.sent.some((p) => p.from === "wallet" && p.to === "payer"), 8_000);
  assert.equal(fiber.channel.wallet, 2 * CKB);
  assert.equal(await balance(tester), 2 * CKB);
});

// ---------- who you are ----------

test("a hand-set cookie can't make you one of the sample people", async () => {
  const app = await shared();
  // The made-up sample tester now holds demo money.
  assert.equal((await app.visitor().post("/api/demo/pay")).status, 200);
  for (const id of ["sample-tester", "two-cents", "sample-founder"]) {
    const v = app.visitor();
    v.cookie = `tc=${id}`;
    const me = (await v.get("/api/me")).body;
    assert.notEqual(me.id, id);
    assert.match(me.handle, /^Stranger /);
    const wallet = (await v.get("/api/wallet")).body;
    assert.deepEqual(wallet.balances, {});
    assert.deepEqual(wallet.myTests, []);
    const check = await v.post("/api/withdraw/check", { invoice: app.fiber.testerInvoice({ amount: CKB }) });
    assert.match(check.body.error, /nothing to withdraw/);
  }
});

// ---------- other sites ----------

test("a POST from another site is refused before anything happens", async () => {
  const app = await shared();
  // Any other site, a neighbour on sslip.io (the same site, to a browser), or a sandboxed frame.
  for (const origin of ["https://evil.example", "https://1-2-3-4.sslip.io", "null"]) {
    const r = await app.visitor().post("/api/tests", TEST, { origin });
    assert.equal(r.status, 403, origin);
    assert.equal(r.setCookie, null); // not even a visitor was made
  }
  // No Origin at all, like curl: let through.
  const r = await app.visitor().post("/api/tests", TEST, { origin: undefined });
  assert.equal(r.status, 200, r.body?.error);
});

test("over HTTPS the cookie is __Host-tc, and cookies other sites plant are ignored", async () => {
  const app = await shared();
  const someone = app.visitor({ https: true });
  const first = await someone.get("/api/me");
  assert.match(first.setCookie, /^__Host-tc=[0-9a-f-]{36}; Path=\/; Max-Age=31536000; HttpOnly; SameSite=Lax; Secure$/);
  assert.equal((await someone.get("/api/me")).body.id, first.body.id);
  assert.equal((await someone.post("/api/tests", TEST)).status, 200);

  // A neighbour on sslip.io can set a plain tc cookie for the whole domain,
  // here holding someone's id. It's ignored, alone or beside a visitor's own.
  const planted = `tc=${first.body.id}`;
  const fresh = app.visitor({ https: true });
  fresh.cookie = planted;
  assert.notEqual((await fresh.get("/api/me")).body.id, first.body.id);
  const victim = app.visitor({ https: true });
  const own = (await victim.get("/api/me")).body.id;
  victim.cookie = `${planted}; ${victim.cookie}`;
  assert.equal((await victim.get("/api/me")).body.id, own);
  // A cookie the server can't decode doesn't break the site either.
  victim.cookie = `junk=%E0%A4%A; ${victim.cookie}`;
  assert.equal((await victim.get("/api/me")).body.id, own);
});

test("responses forbid type sniffing and framing; over HTTPS they ask for HTTPS from then on", async () => {
  const app = await shared();
  for (const path of ["/", "/js/lib.js", "/api/me", "/nope"]) {
    const res = await fetch(`${app.base}${path}`);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff", path);
    assert.equal(res.headers.get("x-frame-options"), "DENY", path);
    assert.equal(res.headers.get("strict-transport-security"), null, path);
  }
  const res = await fetch(`${app.base}/`, { headers: { "x-forwarded-proto": "https" } });
  assert.equal(res.headers.get("strict-transport-security"), "max-age=31536000");
});

// ---------- tests and reports ----------

test("declining a report frees its place for another tester", async () => {
  const app = await shared();
  const founder = app.visitor();
  const testId = await postTest(founder, { slots: 1 });
  const first = await sendReport(app.visitor(), testId);
  assert.equal(first.status, 200, first.body?.error);
  assert.equal((await founder.post(`/api/reports/${first.body.id}/decline`)).status, 200);

  const second = await sendReport(app.visitor(), testId);
  assert.equal(second.status, 200, second.body?.error);
  assert.match((await sendReport(app.visitor(), testId)).body.error, /full/); // and then it's full
});

test("the sample tests stay on the list however many tests are posted", async () => {
  const app = await shared();
  // One more than the list shows, each from its own address.
  for (let i = 0; i < 61; i++) await postTest(app.visitor(), { appName: `Crowd ${i}` });
  const list = (await app.visitor().get("/api/tests")).body;
  assert.equal(list.length, 60 + 3);
  assert.deepEqual(
    list.filter((t) => t.isSample).map((t) => t.id),
    ["sample-explorer", "sample-docs", "sample-excalidraw"],
  );
});

test("one address can post only so many tests an hour", async () => {
  const app = await shared();
  const founder = app.visitor();
  for (let i = 0; i < 10; i++) await postTest(founder);
  const r = await founder.post("/api/tests", TEST);
  assert.equal(r.status, 429);
  assert.match(r.body.error, /from one place/);
  await postTest(app.visitor()); // anyone else still can
});
