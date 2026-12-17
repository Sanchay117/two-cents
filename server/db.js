// SQLite storage, using Node's built-in node:sqlite (no native install step).
import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { DATA_DIR } from "./config.js";

mkdirSync(DATA_DIR, { recursive: true });
export const db = new DatabaseSync(process.env.DB_PATH || `${DATA_DIR}two-cents.db`);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  -- One row per browser. No sign-up: a random id in a cookie.
  CREATE TABLE IF NOT EXISTS people (
    id          TEXT PRIMARY KEY,
    handle      TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  );

  -- A test a founder posts: their app, three tasks, and what each tester earns.
  CREATE TABLE IF NOT EXISTS tests (
    id          TEXT PRIMARY KEY,
    owner_id    TEXT NOT NULL REFERENCES people(id),
    app_name    TEXT NOT NULL,
    app_url     TEXT NOT NULL,
    pitch       TEXT NOT NULL,
    tasks       TEXT NOT NULL,          -- JSON array of 3 strings
    reward      INTEGER NOT NULL,       -- per tester, in shannons
    slots       INTEGER NOT NULL,
    is_sample   INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL
  );

  -- What a tester sends back after trying the app.
  CREATE TABLE IF NOT EXISTS reports (
    id            TEXT PRIMARY KEY,
    test_id       TEXT NOT NULL REFERENCES tests(id),
    tester_id     TEXT NOT NULL REFERENCES people(id),
    answers       TEXT NOT NULL,        -- JSON array, one answer per task
    confusion     TEXT NOT NULL,        -- the one thing that confused or broke
    started_at    INTEGER NOT NULL,
    submitted_at  INTEGER NOT NULL,
    seconds_spent INTEGER NOT NULL,
    device        TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'waiting',  -- waiting | paid | declined
    UNIQUE (test_id, tester_id)
  );

  -- Every Fiber payment Two Cents makes to a tester.
  CREATE TABLE IF NOT EXISTS payouts (
    id            TEXT PRIMARY KEY,
    report_id     TEXT REFERENCES reports(id),
    tester_id     TEXT NOT NULL REFERENCES people(id),
    amount        INTEGER NOT NULL,     -- shannons
    invoice       TEXT,
    payment_hash  TEXT,
    status        TEXT NOT NULL,        -- pending | paid | failed
    fee           INTEGER NOT NULL DEFAULT 0,
    settle_ms     INTEGER,              -- send_payment until Fiber says Success
    error         TEXT,
    is_demo       INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL,
    settled_at    INTEGER
  );

  -- Demo money the wallet node paid back to the payer node.
  CREATE TABLE IF NOT EXISTS recycles (
    id            TEXT PRIMARY KEY,
    asset         TEXT NOT NULL,
    amount        INTEGER NOT NULL,
    payment_hash  TEXT,
    status        TEXT NOT NULL,        -- pending | paid | failed
    fee           INTEGER NOT NULL DEFAULT 0,
    settle_ms     INTEGER,
    error         TEXT,
    created_at    INTEGER NOT NULL
  );

  -- A tester moving their earnings out to their own Fiber node, by pasting
  -- an invoice that node made.
  CREATE TABLE IF NOT EXISTS withdrawals (
    id            TEXT PRIMARY KEY,
    person_id     TEXT NOT NULL REFERENCES people(id),
    asset         TEXT NOT NULL,
    amount        INTEGER NOT NULL,     -- what their node receives
    fee_cap       INTEGER NOT NULL,     -- the most it may spend on routing fees, held back until it settles
    fee           INTEGER,              -- what the fees came to
    invoice       TEXT NOT NULL,
    payment_hash  TEXT NOT NULL,
    payee         TEXT,                 -- the receiving node's pubkey
    status        TEXT NOT NULL,        -- pending | paid | failed
    settle_ms     INTEGER,
    error         TEXT,
    created_at    INTEGER NOT NULL,
    settled_at    INTEGER
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_live_withdrawal_per_invoice ON withdrawals (payment_hash)
    WHERE status != 'failed';

  -- When a test was opened, so we can time the attempt honestly.
  CREATE TABLE IF NOT EXISTS starts (
    test_id     TEXT NOT NULL REFERENCES tests(id),
    tester_id   TEXT NOT NULL REFERENCES people(id),
    started_at  INTEGER NOT NULL,
    PRIMARY KEY (test_id, tester_id)
  );
`);

// Columns added after the first release. Each test and payout keeps the
// currency it was made in, so switching PAYOUT_ASSET never rewrites history.
for (const table of ["tests", "payouts"]) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!columns.includes("asset")) db.exec(`ALTER TABLE ${table} ADD COLUMN asset TEXT NOT NULL DEFAULT 'CKB'`);
}
// The payer's side of the channel right after a payout, for its receipt.
// Payouts made before Dec 16, 2026 don't have it.
if (!db.prepare(`PRAGMA table_info(payouts)`).all().some((c) => c.name === "balance_after")) {
  db.exec(`ALTER TABLE payouts ADD COLUMN balance_after INTEGER`);
}

// A tester's own Fiber node, if they saved one: each payout goes on to it.
if (!db.prepare(`PRAGMA table_info(people)`).all().some((c) => c.name === "node_pubkey")) {
  db.exec(`ALTER TABLE people ADD COLUMN node_pubkey TEXT`);
}
// Withdrawals Two Cents sent by itself to a saved node are 'auto' (the rest,
// from a pasted invoice, are 'invoice'), with the payout that set each one off.
const withdrawalColumns = db.prepare(`PRAGMA table_info(withdrawals)`).all().map((c) => c.name);
if (!withdrawalColumns.includes("kind")) db.exec(`ALTER TABLE withdrawals ADD COLUMN kind TEXT NOT NULL DEFAULT 'invoice'`);
if (!withdrawalColumns.includes("payout_id")) db.exec(`ALTER TABLE withdrawals ADD COLUMN payout_id TEXT`);

// At most one pending or paid payout per report, enforced by the database too.
try {
  db.exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS one_live_payout_per_report ON payouts (report_id)
     WHERE report_id IS NOT NULL AND status != 'failed'`,
  );
} catch (err) {
  console.warn(`Couldn't add the one-payout-per-report index (a report was paid twice before): ${err.message}`);
}

export const now = () => Date.now();

// What withdrawals take out of a balance: the amount plus the fees once paid.
// One still in flight holds back the amount plus the most it may spend on fees.
const WITHDRAWN = `COALESCE(SUM(amount + CASE status WHEN 'paid' THEN COALESCE(fee, 0) ELSE fee_cap END), 0)`;

// What a person holds in one currency: everything paid to them, less what
// they've withdrawn.
export function balanceOf(personId, asset) {
  const earned = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS n FROM payouts WHERE tester_id = ? AND asset = ? AND status = 'paid'`)
    .get(personId, asset).n;
  const out = db
    .prepare(`SELECT ${WITHDRAWN} AS n FROM withdrawals WHERE person_id = ? AND asset = ? AND status != 'failed'`)
    .get(personId, asset).n;
  return earned - out;
}

// What the wallet node holds for real people in one currency. Payouts to the
// made-up sample testers ("sample-…") are owed to nobody.
export function owedToPeople(asset) {
  const earned = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS n FROM payouts
       WHERE asset = ? AND status = 'paid' AND tester_id NOT LIKE 'sample-%'`,
    )
    .get(asset).n;
  const out = db.prepare(`SELECT ${WITHDRAWN} AS n FROM withdrawals WHERE asset = ? AND status != 'failed'`).get(asset).n;
  return earned - out;
}
