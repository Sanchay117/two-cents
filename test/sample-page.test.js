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
  // Paying the same report from the home page counts too.
  const home = readFileSync(new URL("../public/js/home.js", import.meta.url), "utf8");
  assert.match(home, /keepSamplePayout\(report\.id,/);
});

test("after paying the home page sample, a second tap where the button was can't pay again", async () => {
  const { sampleActionsHTML } = await import("../public/js/lib.js");
  const sample = { tester: "Stranger A7Q2", amount: 2e8, asset: "CKB" };
  const before = sampleActionsHTML(sample);
  assert.match(before, /^\s*<button class="btn copper"[^>]*data-pay[^>]*>Approve and pay 2 CKB<\/button>/);

  const payout = { id: "p1", amount: 2e8, asset: "CKB", status: "paid", settleMs: 90 };
  const balance = (units) => ({ payerBalance: units, asset: "CKB" });
  const after = sampleActionsHTML({ ...sample, paid: { payout, before: balance(28348e7), after: balance(28328e7) } });
  // A done line takes the button's place; paying again is a small link further down.
  assert.match(after, /^\s*<p class="paid-line ok">Paid 2 CKB to Stranger A7Q2 in 90 ms\.<\/p>/);
  assert.doesNotMatch(after, /class="btn/);
  assert.match(after, /2,834\.8 CKB to 2,832\.8 CKB/);
  assert.match(after, /<button class="link-btn" type="button" data-pay>Pay 2 CKB again<\/button>/);
  assert.ok(after.indexOf("data-pay") > after.indexOf("/t/sample"), "the pay-again link comes last");

  // A payment Fiber is still settling isn't called paid yet.
  const slow = sampleActionsHTML({ ...sample, paid: { payout: { ...payout, status: "pending", settleMs: null } } });
  assert.match(slow, /<p class="paid-line">Sent 2 CKB to Stranger A7Q2\. Fiber is still settling it\.<\/p>/);
});

test("the task fields on /new wrap, so a long task can be read on a phone", () => {
  const page = readFileSync(new URL("../public/new.html", import.meta.url), "utf8");
  assert.equal((page.match(/<textarea name="task"/g) || []).length, 3);
  assert.doesNotMatch(page, /<input name="task"/);
});

test("a tester's answer boxes grow with the text, so a long answer can be read whole on a phone", async () => {
  const { fitToText } = await import("../public/js/lib.js");
  // The box is let go to its natural height first (so it can shrink), then set
  // to its text's height plus its border.
  const heights = [];
  const box = { scrollHeight: 260, offsetHeight: 90, clientHeight: 88, style: { set height(v) { heights.push(v); } } };
  fitToText(box);
  assert.deepEqual(heights, ["auto", "262px"]);

  // Each answer box on a test page is fitted when it's drawn (a saved draft can
  // be long) and as the tester types, and never scrolls inside itself.
  const page = readFileSync(new URL("../public/js/test.js", import.meta.url), "utf8");
  assert.equal((page.match(/<textarea name="(answer|confusion)" data-fit/g) || []).length, 2);
  assert.match(page, /fitToText\(/);
  const css = readFileSync(new URL("../public/css/app.css", import.meta.url), "utf8");
  assert.match(css, /textarea\[data-fit\] \{[^}]*overflow: hidden/);
});
