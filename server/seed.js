// Samples, so a visitor can try both sides of Two Cents before any real test
// exists. Each one is labelled as a sample wherever it shows, and payouts made
// from them are demo payouts (is_demo = 1), counted apart from real ones.
//
// - Kopi Ledger, a made-up app with four written reports. Anyone can open its
//   founder page and approve a report, which makes a real demo payout. The
//   first report is also the sample on the home page.
// - Three sample tests of real public apps that anyone can take. There is no
//   founder to read the reports, so Two Cents approves each one straight away.
//
// Samples are written with upserts, so editing this file updates them on the
// next start.
import { ASSETS, PAYOUT_ASSET } from "./config.js";
import { db, now } from "./db.js";

export const SAMPLE = {
  founderId: "sample-founder",
  testerId: "sample-tester",
  testId: "sample",
  reportId: "sample-report",
};

// Samples pay in whatever Two Cents pays out in: 2 CKB, or two cents in RUSD
// for a demo payout and a quarter for a sample test.
export const DEMO_AMOUNT = Number(ASSETS[PAYOUT_ASSET].demo);
const SAMPLE_REWARD = Number(ASSETS[PAYOUT_ASSET].sample);

// The Kopi Ledger test is only a founder's page: its app doesn't exist.
export const isFounderSample = (test) => test.id === SAMPLE.testId;

const HOUSE = { id: "two-cents", handle: "Two Cents" };

const KOPI_TASKS = [
  "Add today's milk delivery as an expense.",
  "Find out how much you spent on beans last week.",
  "Change the currency to rupiah.",
];

const A7Q2_NOTE =
  "I thought the green number on the home screen was my balance. It's actually this month's spend, so I panicked for a second.";

// Two of these show the flags a founder sees: one is rushed and repeats an
// answer, one copies another report's note.
const KOPI_REPORTS = [
  {
    id: SAMPLE.reportId,
    testerId: SAMPLE.testerId,
    handle: "Stranger A7Q2",
    minutesAgo: 52,
    seconds: 372,
    device: "Android phone, 393 px wide",
    answers: [
      "Done in about a minute. The + button was easy to find, but it asked for a supplier before the amount.",
      "Took me three tries. Weekly totals hide under Reports > Custom, not on the home screen.",
      "Couldn't. Settings has a currency list but rupiah isn't in it, so I gave up.",
    ],
    confusion: A7Q2_NOTE,
  },
  {
    id: "sample-report-p4xw",
    testerId: "sample-tester-p4xw",
    handle: "Stranger P4XW",
    minutesAgo: 9,
    seconds: 581,
    device: "iPhone, 390 px wide",
    answers: [
      "Worked. I added 12 litres of milk for 216,000. It wanted a supplier name first and I didn't know one, so I typed \"milk guy\".",
      "Second try. I looked on the home screen, then found Reports > Weekly. The chart has no numbers until you tap a bar.",
      "Rupiah isn't under R. It's under I, as \"Indonesian rupiah (IDR)\". I found it by scrolling, but nearly gave up.",
    ],
    confusion:
      "After I saved the milk, I pressed \"Close day\" and it wiped the next expense I'd half typed, without asking.",
  },
  {
    id: "sample-report-9kdf",
    testerId: "sample-tester-9kdf",
    handle: "Stranger 9KDF",
    minutesAgo: 18,
    seconds: 41,
    device: "Windows PC, 1366 px wide",
    answers: ["ok", "ok", "Couldn't find it."],
    confusion: "Nothing really, it was fine.",
  },
  {
    id: "sample-report-hn2e",
    testerId: "sample-tester-hn2e",
    handle: "Stranger HN2E",
    minutesAgo: 27,
    seconds: 254,
    device: "Android phone, 412 px wide",
    answers: [
      "Added it, but I had to make up a supplier.",
      "Found it under Reports. It took a minute.",
      "Didn't find rupiah anywhere.",
    ],
    confusion: A7Q2_NOTE,
  },
];

// Real apps anyone can open with no sign-up. Two Cents posted these; the apps'
// makers didn't ask for them, and the test page says so.
export const SAMPLE_TESTS = [
  {
    id: "sample-explorer",
    appName: "CKB Explorer (testnet)",
    appUrl: "https://testnet.explorer.nervos.org/",
    pitch: "Look up any block, transaction or address on CKB's test network.",
    tasks: [
      "Find the number of the latest block.",
      "Open block 23,307,267. How many transactions are in it?",
      "One of them starts with 0xc3706fa1 and opened Two Cents' payment channel. How much CKB did it lock?",
    ],
  },
  {
    id: "sample-docs",
    appName: "Nervos CKB docs",
    appUrl: "https://docs.nervos.org/",
    pitch: "The official guide to building on CKB.",
    tasks: [
      "Find how much CKB the smallest normal cell has to hold.",
      "Find where the docs send you to learn about Fiber Network.",
      "Find out how to get free CKB for the test network.",
    ],
  },
  {
    id: "sample-excalidraw",
    appName: "Excalidraw",
    appUrl: "https://excalidraw.com/",
    pitch: "A free online whiteboard for quick sketches that look hand-drawn.",
    tasks: [
      "Draw a box with an arrow pointing to a circle.",
      "Make the arrow dashed.",
      "Save the drawing as a PNG with a transparent background.",
    ],
  },
];

function person(id, handle, t) {
  db.prepare(
    `INSERT INTO people (id, handle, created_at) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET handle = excluded.handle`,
  ).run(id, handle, t);
}

function test({ id, ownerId, appName, appUrl, pitch, tasks, reward, slots }, t) {
  db.prepare(
    `INSERT INTO tests (id, owner_id, app_name, app_url, pitch, tasks, reward, asset, slots, is_sample, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
     ON CONFLICT(id) DO UPDATE SET app_name = excluded.app_name, app_url = excluded.app_url,
       pitch = excluded.pitch, tasks = excluded.tasks, reward = excluded.reward, asset = excluded.asset,
       slots = excluded.slots`,
  ).run(id, ownerId, appName, appUrl, pitch, JSON.stringify(tasks), reward, PAYOUT_ASSET, slots, t);
}

export function seedSample() {
  const t = now();
  person(SAMPLE.founderId, "Sample founder", t);
  person(HOUSE.id, HOUSE.handle, t);

  test(
    {
      id: SAMPLE.testId,
      ownerId: SAMPLE.founderId,
      appName: "Kopi Ledger (sample app)",
      appUrl: "https://example.com",
      pitch: "Track what your café spends on beans, milk and cups, from your phone.",
      tasks: KOPI_TASKS,
      reward: DEMO_AMOUNT,
      slots: 5,
    },
    t,
  );
  for (const r of KOPI_REPORTS) {
    person(r.testerId, r.handle, t);
    const submittedAt = t - r.minutesAgo * 60_000;
    // Sample reports always stay "waiting", so every visitor can approve them.
    db.prepare(
      `INSERT INTO reports (id, test_id, tester_id, answers, confusion, started_at, submitted_at, seconds_spent, device, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting')
       ON CONFLICT(id) DO UPDATE SET answers = excluded.answers, confusion = excluded.confusion,
         started_at = excluded.started_at, submitted_at = excluded.submitted_at,
         seconds_spent = excluded.seconds_spent, device = excluded.device, status = 'waiting'`,
    ).run(
      r.id,
      SAMPLE.testId,
      r.testerId,
      JSON.stringify(r.answers),
      r.confusion,
      submittedAt - r.seconds * 1000,
      submittedAt,
      r.seconds,
      r.device,
    );
  }

  // Sample tests never fill up.
  for (const s of SAMPLE_TESTS) test({ ...s, ownerId: HOUSE.id, reward: SAMPLE_REWARD, slots: 100_000 }, t);
}
