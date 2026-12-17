// Two Cents web server: serves the pages in public/ and a small JSON API.
// No framework, so the whole request path is readable in this one file.
import { createServer } from "node:http";
import { randomUUID, randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { ASSETS, HOST, PAYOUT_ASSET, PORT, ROOT_DIR, SAMPLE_PAYOUTS_PER_DAY, TIMES_SINCE, TRUST_PROXY } from "./config.js";
import { balanceOf, db, now } from "./db.js";
import { channelState, getPayout, payTester, payer, wallet } from "./payouts.js";
import { DEMO_AMOUNT, SAMPLE, isFounderSample, seedSample } from "./seed.js";
import {
  forgetNode,
  forwardError,
  forwardFor,
  maxWithdrawal,
  previewWithdrawal,
  publicWithdrawal,
  saveNode,
  savedNode,
  withdraw,
} from "./withdrawals.js";

seedSample();

const PUBLIC_DIR = join(ROOT_DIR, "public");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

// Page routes. Each page is a static HTML file that loads its data from the API.
const PAGES = [
  [/^\/$/, "index.html"],
  [/^\/tests$/, "tests.html"],
  [/^\/new$/, "new.html"],
  [/^\/reports$/, "reports.html"],
  [/^\/wallet$/, "wallet.html"],
  [/^\/t\/[\w-]+$/, "test.html"],
  [/^\/p\/[\w-]+$/, "payout.html"],
];

// ---------- people (no sign-up: a random id in a cookie) ----------

const HANDLE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function newHandle() {
  let s = "";
  for (let i = 0; i < 4; i++) s += HANDLE_CHARS[randomInt(HANDLE_CHARS.length)];
  return `Stranger ${s}`;
}

// Values are taken as they are, never decoded: ours are plain UUIDs, and a
// malformed cookie set by another site must not break the request.
function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k) out[k] = v.join("=");
  }
  return out;
}

// Whether the visitor came over HTTPS. Only our own proxy can say so.
function isHttps(req) {
  return TRUST_PROXY && req.headers["x-forwarded-proto"] === "https";
}

// Visitor ids are the random UUIDs minted below. A cookie holding anything
// else, like a hand-set "tc=sample-tester", gets a new visitor instead, so
// nobody can step into a sample person (and their demo money) or the house.
const MINTED_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Over HTTPS the cookie is called __Host-tc. Browsers take a cookie with
// that name only from this exact host, so another site under the same
// domain (any other *.sslip.io host) can't plant its own id in a visitor's
// browser and collect what they earn. Plain http, on your own machine,
// uses tc.
function me(req, res) {
  const name = isHttps(req) ? "__Host-tc" : "tc";
  const id = cookies(req)[name];
  if (id && MINTED_ID.test(id)) {
    const person = db.prepare(`SELECT * FROM people WHERE id = ?`).get(id);
    if (person) return person;
  }
  const person = { id: randomUUID(), handle: newHandle(), created_at: now() };
  db.prepare(`INSERT INTO people (id, handle, created_at) VALUES (?, ?, ?)`).run(person.id, person.handle, person.created_at);
  const secure = isHttps(req) ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${name}=${person.id}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}`);
  return person;
}

// Browsers name the site that sent a request in its Origin header. Changes
// (every POST) are taken only from Two Cents' own pages, so a page on any
// other site can't approve, withdraw or post in a visitor's name. That
// includes a neighbour on sslip.io, which browsers count as the same site
// and send our cookie to. Today's browsers send Origin with every POST; a
// request without one (curl, a script) is let through.
function fromAnotherSite(req) {
  const origin = req.headers.origin;
  return origin !== undefined && origin !== `${isHttps(req) ? "https" : "http"}://${req.headers.host}`;
}

// ---------- helpers ----------

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32_000) throw new HttpError(413, "That's too much text.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "Couldn't read that request.");
  }
}

function text(value, label, min, max) {
  const s = typeof value === "string" ? value.trim() : "";
  if (s.length < min) throw new HttpError(400, `${label} is too short.`);
  if (s.length > max) throw new HttpError(400, `${label} is too long (${max} characters at most).`);
  return s;
}

// CKB, RUSD and cWBTC all have 8 decimal places: 1 of any = 100,000,000 units.
const toUnits = (n) => Math.round(Number(n) * 1e8);

function testRow(id) {
  const test = db.prepare(`SELECT * FROM tests WHERE id = ?`).get(id);
  if (!test) throw new HttpError(404, "That test doesn't exist.");
  return test;
}

function publicTest(test) {
  // A declined report gives its place back, so the founder still gets as
  // many testers as they asked for.
  const counts = db
    .prepare(
      `SELECT COUNT(*) AS reports, SUM(status = 'paid') AS paid, SUM(status != 'declined') AS taken
       FROM reports WHERE test_id = ?`,
    )
    .get(test.id);
  const owner = db.prepare(`SELECT handle FROM people WHERE id = ?`).get(test.owner_id);
  return {
    id: test.id,
    appName: test.app_name,
    appUrl: test.app_url,
    pitch: test.pitch,
    tasks: JSON.parse(test.tasks),
    reward: test.reward,
    asset: test.asset,
    slots: test.slots,
    reports: counts.reports,
    paid: counts.paid || 0,
    slotsLeft: Math.max(0, test.slots - (counts.taken || 0)),
    isSample: !!test.is_sample,
    owner: owner?.handle,
    createdAt: test.created_at,
  };
}

// Signs that a report was rushed or copied. The founder sees them next to the
// report and decides; nothing is blocked automatically.
function reportFlags(r, answers) {
  const flags = [];
  if (r.seconds_spent !== null && r.seconds_spent < 60) flags.push("Finished in under a minute");
  const distinct = new Set(answers.map((a) => a.trim().toLowerCase()));
  if (distinct.size < answers.length) flags.push("Gave the same answer twice");
  // Only the later of two matching notes is flagged: the earlier one is the original.
  const copied = db
    .prepare(
      `SELECT 1 FROM reports WHERE test_id = ? AND id != ? AND submitted_at < ? AND lower(trim(confusion)) = lower(trim(?))`,
    )
    .get(r.test_id, r.id, r.submitted_at, r.confusion);
  if (copied) flags.push("Same note as another report");
  return flags;
}

function publicReport(r) {
  const tester = db.prepare(`SELECT handle FROM people WHERE id = ?`).get(r.tester_id);
  const payout = db
    .prepare(`SELECT id, payment_hash, settle_ms, amount FROM payouts WHERE report_id = ? AND status = 'paid'`)
    .get(r.id);
  const answers = JSON.parse(r.answers);
  return {
    id: r.id,
    tester: tester?.handle,
    answers,
    confusion: r.confusion,
    secondsSpent: r.seconds_spent,
    device: r.device,
    status: r.status,
    submittedAt: r.submitted_at,
    flags: reportFlags(r, answers),
    payout: payout
      ? { id: payout.id, paymentHash: payout.payment_hash, settleMs: payout.settle_ms, amount: payout.amount }
      : null,
  };
}

function publicPayout(p) {
  if (!p) return null;
  const tester = db.prepare(`SELECT handle FROM people WHERE id = ?`).get(p.tester_id);
  const report = p.report_id ? db.prepare(`SELECT test_id FROM reports WHERE id = ?`).get(p.report_id) : null;
  const test = report ? db.prepare(`SELECT id, app_name, is_sample FROM tests WHERE id = ?`).get(report.test_id) : null;
  return {
    id: p.id,
    tester: tester?.handle,
    amount: p.amount,
    asset: p.asset,
    status: p.status,
    paymentHash: p.payment_hash,
    invoice: p.invoice,
    fee: p.fee,
    settleMs: p.settle_ms,
    // What was left on Two Cents' side of the channel right after this payout.
    balanceAfter: p.balance_after ?? null,
    isDemo: !!p.is_demo,
    test: test
      ? { id: test.id, appName: test.app_name, isSample: !!test.is_sample }
      : p.is_demo
        ? { id: SAMPLE.testId, appName: "Sample report", isSample: true }
        : null,
    createdAt: p.created_at,
    settledAt: p.settled_at,
    error: p.error,
    // If the tester saved their own node, the payment that took it on there.
    forward: forwardFor(p.id),
  };
}

// The visitor's address, for the demo rate limit. Anyone can send an
// X-Forwarded-For header, so it's only read behind our own proxy
// (TRUST_PROXY=1), and then only its last entry, which the proxy added.
function clientIp(req) {
  if (TRUST_PROXY) {
    const hops = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (hops.length) return hops.at(-1);
  }
  return req.socket.remoteAddress;
}

// Rate limits by address: at most perHour in any hour, and at least gapMs
// apart. A new cookie is free to get, a new address isn't. Kept in memory,
// so a restart clears them.
function limiter({ gapMs, perHour }) {
  const seen = new Map();
  return (ip) => {
    const t = now();
    if (seen.size > 5_000) {
      for (const [key, list] of seen) if (t - list.at(-1) > 3_600_000) seen.delete(key);
    }
    const hits = (seen.get(ip) || []).filter((h) => t - h < 3_600_000);
    if (hits.length && t - hits.at(-1) < gapMs) return false;
    if (hits.length >= perHour) return false;
    hits.push(t);
    seen.set(ip, hits);
    return true;
  };
}

// Demo payouts (the sample report, and reports on sample tests), so one
// visitor can't drain the channel.
const allowDemo = limiter({ gapMs: 3_000, perHour: 30 });
// Posting tests, so one visitor can't bury the list.
const allowPost = limiter({ gapMs: 0, perHour: 10 });

// Reports on the sample tests anyone can take, in the last 24 hours. One whose
// payment failed is dropped (see markFailed in payouts.js), so it doesn't
// count. Reports are counted, not payouts: a report is saved in the same step
// as this check, while its payment waits its turn in the queue, so many at
// once can't all slip under the limit.
function sampleReportsToday() {
  return db
    .prepare(
      `SELECT COUNT(*) AS n FROM reports r JOIN tests t ON t.id = r.test_id
       WHERE t.is_sample = 1 AND t.id != ? AND r.submitted_at > ?`,
    )
    .get(SAMPLE.testId, now() - 86_400_000).n;
}

// ---------- API ----------

const api = [];
const route = (method, pattern, handler) => api.push({ method, pattern, handler });

// The header and Reports page share the same counts. Only the owner gets
// these summaries. The answers stay on the individual test page.
route("GET", /^\/api\/me$/, (req, res, p) => {
  const { min, max, step, suggested } = ASSETS[PAYOUT_ASSET];
  const postedTests = db.prepare(
    `SELECT t.id, t.app_name AS appName, t.created_at AS createdAt,
            COUNT(r.id) AS reports,
            COUNT(*) FILTER (WHERE r.status = 'waiting') AS waiting,
            COUNT(*) FILTER (WHERE r.status = 'paid') AS paid
       FROM tests t LEFT JOIN reports r ON r.test_id = t.id
      WHERE t.owner_id = ? AND t.is_sample = 0
      GROUP BY t.id ORDER BY (waiting > 0) DESC, t.created_at DESC`,
  ).all(p.id);
  return {
    id: p.id,
    handle: p.handle,
    postedTests,
    asset: PAYOUT_ASSET,
    balance: balanceOf(p.id, PAYOUT_ASSET),
    reward: { min, max, step, suggested },
  };
});

route("GET", /^\/api\/overview$/, async () => {
  const paid = db
    .prepare(
      `SELECT COUNT(*) AS n, SUM(is_demo = 0) AS real,
         SUM(CASE WHEN asset = ? THEN amount ELSE 0 END) AS total,
         COUNT(DISTINCT CASE WHEN is_demo = 0 THEN tester_id END) AS testers
       FROM payouts WHERE status = 'paid'`,
    )
    .get(PAYOUT_ASSET);
  const realTests = db.prepare(`SELECT COUNT(*) AS n FROM tests WHERE is_sample = 0`).get().n;
  const realReports = db
    .prepare(`SELECT COUNT(*) AS n FROM reports r JOIN tests t ON t.id = r.test_id WHERE t.is_sample = 0`)
    .get().n;
  // Payout times count every successful payout, or only those from TIMES_SINCE on.
  const timed = `FROM payouts WHERE status = 'paid' AND settle_ms IS NOT NULL AND created_at >= ?`;
  const since = TIMES_SINCE ?? 0;
  const times = db.prepare(`SELECT COUNT(*) AS n, MIN(settle_ms) AS fastest, MAX(settle_ms) AS slowest ${timed}`).get(since);
  // Demo payouts over the same stretch, so the home page's numbers add up.
  const demoPayouts = db
    .prepare(`SELECT COUNT(*) AS n FROM payouts WHERE status = 'paid' AND is_demo = 1 AND created_at >= ?`)
    .get(since).n;
  // Average the middle pair for even counts, or just the middle time for odd counts.
  const middleCount = times.n % 2 === 0 ? 2 : 1;
  const medianMs = times.n
    ? db
        .prepare(
          `SELECT AVG(settle_ms) AS ms FROM (
             SELECT settle_ms ${timed}
             ORDER BY settle_ms LIMIT ? OFFSET ?
           )`,
        )
        .get(since, middleCount, (times.n - middleCount) / 2).ms
    : null;
  const recent = db
    .prepare(`SELECT * FROM payouts WHERE status = 'paid' ORDER BY settled_at DESC LIMIT 6`)
    .all()
    .map(publicPayout);
  // The nodes can be online with no channel in the payout currency yet
  // (a token channel not opened), so the page is told both.
  let channel = null;
  let nodesOnline = true;
  try {
    channel = await channelState();
  } catch {
    nodesOnline = false; // the page says so
  }
  return {
    asset: PAYOUT_ASSET,
    nodesOnline,
    realTests,
    realReports,
    payouts: paid.n,
    realPayouts: paid.real || 0,
    demoPayouts,
    testersPaid: paid.testers || 0,
    totalPaid: paid.total || 0,
    medianMs,
    // The spread around the median, so a visitor whose payout took longer can see it's in range.
    fastestMs: times.fastest ?? null,
    slowestMs: times.slowest ?? null,
    timedPayouts: times.n,
    timesSince: TIMES_SINCE === null ? null : new Date(TIMES_SINCE).toISOString(),
    channel,
    sample: {
      test: publicTest(testRow(SAMPLE.testId)),
      report: publicReport(db.prepare(`SELECT * FROM reports WHERE id = ?`).get(SAMPLE.reportId)),
      demoAmount: DEMO_AMOUNT,
    },
    recent,
  };
});

// The newest real tests, then the sample tests anyone can take (not Kopi
// Ledger, whose app doesn't exist). The samples are read apart from the
// rest, so no number of new tests can push them off the list. The page puts
// real open tests first.
route("GET", /^\/api\/tests$/, () =>
  [
    ...db.prepare(`SELECT * FROM tests WHERE is_sample = 0 ORDER BY created_at DESC LIMIT 60`).all(),
    ...db.prepare(`SELECT * FROM tests WHERE is_sample = 1 AND id != ? ORDER BY rowid`).all(SAMPLE.testId),
  ].map(publicTest),
);

route("POST", /^\/api\/tests$/, async (req, res, p) => {
  const body = await readJson(req);
  const appName = text(body.appName, "The app name", 2, 60);
  const appUrl = text(body.appUrl, "The link", 8, 300);
  if (!/^https?:\/\/[^\s]+\.[^\s]+/.test(appUrl)) throw new HttpError(400, "The link should start with https://");
  const pitch = text(body.pitch, "The one-line pitch", 5, 200);
  if (!Array.isArray(body.tasks) || body.tasks.length !== 3) throw new HttpError(400, "Write three tasks.");
  const tasks = body.tasks.map((t, i) => text(t, `Task ${i + 1}`, 5, 160));
  // Small caps while payouts come from Two Cents' own testnet channel.
  const { min, max } = ASSETS[PAYOUT_ASSET];
  const reward = Number(body.reward);
  if (!(reward >= min && reward <= max)) throw new HttpError(400, `Pay between ${min} and ${max} ${PAYOUT_ASSET} per tester.`);
  const slots = Number(body.slots);
  if (!(Number.isInteger(slots) && slots >= 1 && slots <= 10)) throw new HttpError(400, "Ask for 1 to 10 testers.");
  // Checked last, so a form sent back for a fix doesn't count.
  if (!allowPost(clientIp(req))) {
    throw new HttpError(429, "Only so many tests can be posted in an hour from one place. Try again later.");
  }
  const id = randomUUID().slice(0, 8);
  db.prepare(
    `INSERT INTO tests (id, owner_id, app_name, app_url, pitch, tasks, reward, asset, slots, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, p.id, appName, appUrl, pitch, JSON.stringify(tasks), toUnits(reward), PAYOUT_ASSET, slots, now());
  return { id };
});

route("GET", /^\/api\/tests\/([\w-]+)$/, (req, res, p, [id]) => {
  const test = testRow(id);
  const isOwner = test.owner_id === p.id;
  // Kopi Ledger's founder page is open to everyone.
  const isSampleFounder = isFounderSample(test);
  const out = { test: publicTest(test), isOwner, isSampleFounder };
  if (isOwner || isSampleFounder) {
    out.reports = db
      .prepare(`SELECT * FROM reports WHERE test_id = ? ORDER BY submitted_at DESC`)
      .all(id)
      .map(publicReport);
  } else {
    const mine = db.prepare(`SELECT * FROM reports WHERE test_id = ? AND tester_id = ?`).get(id, p.id);
    out.myReport = mine ? publicReport(mine) : null;
    out.startedAt = db.prepare(`SELECT started_at FROM starts WHERE test_id = ? AND tester_id = ?`).get(id, p.id)?.started_at || null;
  }
  return out;
});

route("POST", /^\/api\/tests\/([\w-]+)\/start$/, (req, res, p, [id]) => {
  const test = testRow(id);
  if (test.owner_id === p.id) throw new HttpError(400, "You can't test your own app.");
  db.prepare(`INSERT OR IGNORE INTO starts (test_id, tester_id, started_at) VALUES (?, ?, ?)`).run(id, p.id, now());
  return { startedAt: db.prepare(`SELECT started_at FROM starts WHERE test_id = ? AND tester_id = ?`).get(id, p.id).started_at };
});

route("POST", /^\/api\/tests\/([\w-]+)\/report$/, async (req, res, p, [id]) => {
  const test = testRow(id);
  if (isFounderSample(test)) throw new HttpError(400, "Kopi Ledger is made up, so it can't be tested. Pick a test from the list.");
  if (test.owner_id === p.id) throw new HttpError(400, "You can't test your own app.");
  if (db.prepare(`SELECT 1 FROM reports WHERE test_id = ? AND tester_id = ?`).get(id, p.id)) {
    throw new HttpError(400, "You've already sent a report for this test.");
  }
  if (publicTest(test).slotsLeft <= 0) throw new HttpError(400, "This test is full.");
  const body = await readJson(req);
  if (!Array.isArray(body.answers) || body.answers.length !== 3) throw new HttpError(400, "Answer all three tasks.");
  const answers = body.answers.map((a, i) => text(a, `Your answer to task ${i + 1}`, 2, 1000));
  const confusion = text(body.confusion, "The thing that confused you", 5, 1000);
  const device = text(body.device || "unknown device", "Device", 1, 80);
  // Checked before saving, so a tester who hits a limit can send again later.
  // The day's limit goes first, so it doesn't use up the address's.
  if (test.is_sample) {
    if (sampleReportsToday() >= SAMPLE_PAYOUTS_PER_DAY) {
      throw new HttpError(
        429,
        `Sample tests pay for at most ${SAMPLE_PAYOUTS_PER_DAY} reports a day, and today's are used up. Try again later.`,
      );
    }
    if (!allowDemo(clientIp(req))) {
      throw new HttpError(429, "Sample tests pay out a limited number of times an hour from one place. Try again in a few minutes.");
    }
  }
  const started = db.prepare(`SELECT started_at FROM starts WHERE test_id = ? AND tester_id = ?`).get(id, p.id);
  const startedAt = started?.started_at || now();
  const reportId = randomUUID();
  db.prepare(
    `INSERT INTO reports (id, test_id, tester_id, answers, confusion, started_at, submitted_at, seconds_spent, device)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(reportId, id, p.id, JSON.stringify(answers), confusion, startedAt, now(), Math.round((now() - startedAt) / 1000), device);

  // A sample test has no founder to read reports, so Two Cents approves each
  // one straight away. It counts as a demo payout, never as a real one.
  let payoutError = null;
  if (test.is_sample) {
    try {
      await payTester({
        testerId: p.id,
        reportId,
        amount: test.reward,
        asset: test.asset,
        description: `Two Cents sample test: ${test.app_name}`,
        isDemo: true,
      });
    } catch (err) {
      // Slow isn't failed: the report stays, and is paid once Fiber confirms it.
      if (err.status !== 504) {
        // The report was dropped with the failed payout, so it can be sent again.
        const why = /fetch failed|ECONNREFUSED/.test(String(err.cause || err.message))
          ? "The Fiber nodes are offline right now."
          : err.status === 503
            ? err.message
            : "The payment didn't go through.";
        throw new HttpError(
          503,
          `${why} Nothing was paid, and your report wasn't saved. Your answers are still here, so you can send it again later.`,
        );
      }
      payoutError = err.message;
    }
  }
  return { ...publicReport(db.prepare(`SELECT * FROM reports WHERE id = ?`).get(reportId)), payoutError };
});

route("POST", /^\/api\/reports\/([\w-]+)\/(approve|decline)$/, async (req, res, p, [id, action]) => {
  const report = db.prepare(`SELECT * FROM reports WHERE id = ?`).get(id);
  if (!report) throw new HttpError(404, "That report doesn't exist.");
  const test = testRow(report.test_id);
  if (test.owner_id !== p.id) throw new HttpError(403, "Only the person who posted this test can do that.");
  if (report.status !== "waiting") throw new HttpError(400, `This report is already ${report.status}.`);
  if (action === "decline") {
    // Refused once a payment for it has started, so approve and decline can't both win.
    const done = db
      .prepare(
        `UPDATE reports SET status = 'declined' WHERE id = ? AND status = 'waiting'
         AND NOT EXISTS (SELECT 1 FROM payouts WHERE report_id = ? AND status != 'failed')`,
      )
      .run(id, id);
    if (!done.changes) throw new HttpError(409, "This report is already being paid.");
    return { status: "declined" };
  }
  const payout = await payTester({
    testerId: report.tester_id,
    reportId: report.id,
    amount: test.reward,
    asset: test.asset,
    description: `Two Cents: ${test.app_name}`,
  });
  return { payout: publicPayout(payout), channel: await channelState(test.asset) };
});

// Approving a sample report: the home page's, or any of the four on Kopi
// Ledger's founder page. The report itself stays "waiting" for the next visitor.
route("POST", /^\/api\/demo\/pay$/, async (req, res) => {
  const body = await readJson(req);
  let testerId = SAMPLE.testerId;
  if (body.reportId) {
    const report = db
      .prepare(`SELECT tester_id FROM reports WHERE id = ? AND test_id = ?`)
      .get(String(body.reportId), SAMPLE.testId);
    if (!report) throw new HttpError(404, "That isn't one of the sample reports.");
    testerId = report.tester_id;
  }
  if (!allowDemo(clientIp(req))) throw new HttpError(429, "Easy there. Try again in a few seconds.");
  const before = await channelState();
  const payout = await payTester({
    testerId,
    amount: DEMO_AMOUNT,
    asset: PAYOUT_ASSET,
    description: "Two Cents demo: sample report",
    isDemo: true,
  });
  return { payout: publicPayout(payout), before, after: await channelState() };
});

route("GET", /^\/api\/wallet$/, (req, res, p) => {
  const payouts = db
    .prepare(`SELECT * FROM payouts WHERE tester_id = ? AND status = 'paid' ORDER BY settled_at DESC`)
    .all(p.id)
    .map(publicPayout);
  const waiting = db
    .prepare(
      `SELECT r.id, t.app_name, t.reward, t.asset, r.submitted_at FROM reports r JOIN tests t ON t.id = r.test_id
       WHERE r.tester_id = ? AND r.status = 'waiting' ORDER BY r.submitted_at DESC`,
    )
    .all(p.id);
  const mine = db.prepare(`SELECT * FROM tests WHERE owner_id = ? ORDER BY created_at DESC`).all(p.id).map(publicTest);
  const withdrawals = db
    .prepare(`SELECT * FROM withdrawals WHERE person_id = ? AND status != 'failed' ORDER BY created_at DESC`)
    .all(p.id)
    .map(publicWithdrawal);
  // One balance per currency: amounts in different currencies never add up together.
  const balances = {};
  const withdrawable = {};
  for (const asset of new Set([...payouts, ...withdrawals].map((x) => x.asset))) {
    balances[asset] = balanceOf(p.id, asset);
    withdrawable[asset] = Math.max(0, maxWithdrawal(balances[asset]));
  }
  const node = savedNode(p.id);
  return {
    handle: p.handle,
    balances,
    withdrawable,
    payouts,
    withdrawals,
    waiting,
    myTests: mine,
    node: node ? { pubkey: node } : null,
    forwardError: forwardError(p.id),
  };
});

// Saving your own node: Two Cents plans a payment there first (nothing is
// sent), then sends each payout on to it by itself.
route("POST", /^\/api\/node$/, async (req, res, p) => {
  const body = await readJson(req);
  return { node: await saveNode(p.id, body.pubkey) };
});

route("POST", /^\/api\/node\/forget$/, (req, res, p) => {
  forgetNode(p.id);
  return { node: null };
});

// Withdrawing to your own Fiber node: check the pasted invoice and plan the
// route first (nothing is sent), then send it.
function invoiceFrom(body, p) {
  const held = db
    .prepare(`SELECT COUNT(*) AS n FROM payouts WHERE tester_id = ? AND status = 'paid'`)
    .get(p.id).n;
  if (!held) throw new HttpError(400, "You have nothing to withdraw yet. Take a test to earn some.");
  return body.invoice;
}

route("POST", /^\/api\/withdraw\/check$/, async (req, res, p) => {
  const body = await readJson(req);
  return previewWithdrawal(p.id, invoiceFrom(body, p));
});

route("POST", /^\/api\/withdraw$/, async (req, res, p) => {
  const body = await readJson(req);
  return { withdrawal: publicWithdrawal(await withdraw(p.id, invoiceFrom(body, p))) };
});

route("GET", /^\/api\/payouts\/([\w-]+)$/, async (req, res, p, [id]) => {
  const payout = getPayout(id);
  if (!payout) throw new HttpError(404, "That payout doesn't exist.");
  return { payout: publicPayout(payout), channel: await channelState(payout.asset).catch(() => null) };
});

route("GET", /^\/api\/health$/, async () => {
  const [a, b] = await Promise.all([payer.nodeInfo(), wallet.nodeInfo()]);
  return { payer: a.version, wallet: b.version, channel: await channelState() };
});

// ---------- server ----------

// Pages share one header and footer, kept in public/partials/.
async function servePage(res, file) {
  const read = (name) => readFile(join(PUBLIC_DIR, name), "utf8");
  const [page, header, footer] = await Promise.all([read(file), read("partials/header.html"), read("partials/footer.html")]);
  res.writeHead(200, { "content-type": MIME[".html"], "cache-control": "no-cache" });
  res.end(page.replace("<!-- header -->", header).replace("<!-- footer -->", footer));
}

async function serveFile(res, file) {
  const path = normalize(join(PUBLIC_DIR, file));
  if (!path.startsWith(PUBLIC_DIR)) throw new HttpError(404, "Not found");
  const body = await readFile(path).catch(() => null);
  if (!body) throw new HttpError(404, "Not found");
  const type = MIME[extname(path)] || "application/octet-stream";
  // no-cache: browsers check back each time, so a deploy is never half-cached.
  res.writeHead(200, { "content-type": type, "cache-control": "no-cache" });
  res.end(body);
}

const server = createServer(async (req, res) => {
  // Browsers mustn't guess a file's type, and no other site may show these
  // pages in a frame, where a hidden click could approve a payout. Over
  // HTTPS, browsers are asked to use nothing else here for a year.
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  if (isHttps(req)) res.setHeader("Strict-Transport-Security", "max-age=31536000");
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname.startsWith("/api/")) {
      if (req.method !== "GET" && req.method !== "HEAD" && fromAnotherSite(req)) {
        throw new HttpError(403, "Two Cents only takes changes from its own pages.");
      }
      const person = me(req, res);
      for (const r of api) {
        const match = r.method === req.method && url.pathname.match(r.pattern);
        if (match) return send(res, 200, await r.handler(req, res, person, match.slice(1)));
      }
      throw new HttpError(404, "Unknown API route");
    }
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Method not allowed");
    const page = PAGES.find(([re]) => re.test(url.pathname));
    if (page) {
      me(req, res); // give every visitor an id on their first page view
      return await servePage(res, page[1]);
    }
    return await serveFile(res, url.pathname.slice(1));
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    if (url.pathname.startsWith("/api/")) {
      const message =
        status === 500 && /fetch failed|ECONNREFUSED/.test(String(err.cause || err.message))
          ? "The Fiber nodes are offline right now."
          : err.message;
      return send(res, status, { error: message });
    }
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
    res.end(status === 404 ? "Not found" : "Something went wrong");
  }
});

server.listen(PORT, HOST, () => console.log(`Two Cents on http://${HOST || "127.0.0.1"}:${PORT}`));
