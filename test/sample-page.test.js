// The sample founder page (/t/sample) is shared by every visitor, so the server
// keeps its reports waiting for the next one. Checked without a browser: the
// payouts this browser made from it are kept, and shown as paid after a reload.
//
//   npm test

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("the sample founder page shows this browser's payouts as paid after a reload", async () => {
  const { keepSamplePayout, samplePayouts, withSamplePayouts } = await import("../public/js/lib.js");
  const saved = new Map();
  const storage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, String(v)) };
  const reports = [
    { id: "r1", status: "waiting" },
    { id: "r2", status: "waiting" },
  ];
  assert.deepEqual(withSamplePayouts(reports, samplePayouts(storage)), reports);

  const payout = { id: "p1", amount: 2e8, settleMs: 96, paymentHash: "0xabc" };
  keepSamplePayout("r2", payout, storage);
  assert.deepEqual(withSamplePayouts(reports, samplePayouts(storage)), [
    { id: "r1", status: "waiting" },
    { id: "r2", status: "paid", payout },
  ]);

  // Something unreadable in storage starts over instead of breaking the page.
  saved.set([...saved.keys()][0], "{not json");
  assert.deepEqual(samplePayouts(storage), {});

  // The page keeps a payout when it's approved, and applies them when it loads.
  const page = readFileSync(new URL("../public/js/test.js", import.meta.url), "utf8");
  assert.match(page, /keepSamplePayout\(/);
  assert.match(page, /withSamplePayouts\(/);
});
