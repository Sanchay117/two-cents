// The sample report on the home page, so a visitor can try "approve and pay"
// before any real test exists. It is labelled as a sample everywhere it shows,
// and payouts made from it are counted apart from real ones.
import { db, now } from "./db.js";
import { SHANNONS_PER_CKB } from "./fiber.js";

export const SAMPLE = {
  founderId: "sample-founder",
  testerId: "sample-tester",
  testId: "sample",
  reportId: "sample-report",
};

export const DEMO_AMOUNT = Number(2n * SHANNONS_PER_CKB); // 2 CKB per demo payout

export function seedSample() {
  const t = now();
  db.prepare(`INSERT OR IGNORE INTO people (id, handle, created_at) VALUES (?, ?, ?)`).run(
    SAMPLE.founderId,
    "Sample founder",
    t,
  );
  db.prepare(`INSERT OR IGNORE INTO people (id, handle, created_at) VALUES (?, ?, ?)`).run(
    SAMPLE.testerId,
    "Stranger A7Q2",
    t,
  );
  db.prepare(
    `INSERT OR IGNORE INTO tests (id, owner_id, app_name, app_url, pitch, tasks, reward, slots, is_sample, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  ).run(
    SAMPLE.testId,
    SAMPLE.founderId,
    "Kopi Ledger (sample app)",
    "https://example.com",
    "Track what your café spends on beans, milk and cups, from your phone.",
    JSON.stringify([
      "Add today's milk delivery as an expense.",
      "Find out how much you spent on beans last week.",
      "Change the currency to rupiah.",
    ]),
    DEMO_AMOUNT,
    5,
    t,
  );
  db.prepare(
    `INSERT OR IGNORE INTO reports (id, test_id, tester_id, answers, confusion, started_at, submitted_at, seconds_spent, device, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting')`,
  ).run(
    SAMPLE.reportId,
    SAMPLE.testId,
    SAMPLE.testerId,
    JSON.stringify([
      "Done in about a minute. The + button was easy to find, but it asked for a supplier before the amount.",
      "Took me three tries. Weekly totals hide under Reports > Custom, not on the home screen.",
      "Couldn't. Settings has a currency list but rupiah isn't in it, so I gave up.",
    ]),
    "I thought the green number on the home screen was my balance. It's actually this month's spend, so I panicked for a second.",
    t - 372_000,
    t,
    372,
    "Android phone, 393 px wide",
  );
}
