// How pages show numbers, checked without a browser: the formatting helpers in
// public/js/lib.js, and that every page uses them.
//
//   npm test

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const JS = fileURLToPath(new URL("../public/js/", import.meta.url));

test("settle times group thousands like the amounts do: 3,776 ms, not 3776 ms", async () => {
  const { millis } = await import("../public/js/lib.js");
  // A no-break space (\u00a0) keeps "ms" on the number's line on a phone.
  assert.equal(millis(3776), "3,776\u00a0ms");
  assert.equal(millis(96), "96\u00a0ms");
  assert.equal(millis(null), "?\u00a0ms");
  // A page that prints a settle time itself shows "3776 ms" again.
  for (const file of readdirSync(JS).filter((f) => f.endsWith(".js"))) {
    const source = readFileSync(JS + file, "utf8");
    assert.doesNotMatch(source, /settleMs[^`]*?\}\s*ms\b/, `${file} prints a settle time without millis()`);
  }
});

test("a receipt shows what was left right after its payment, and when it settled", async () => {
  const { noteHTML, when } = await import("../public/js/lib.js");
  const settledAt = Date.UTC(2026, 11, 16, 5, 52);
  const payout = {
    id: "p1",
    tester: "Stranger A7Q2",
    amount: 2e8,
    asset: "CKB",
    fee: 0,
    settleMs: 463,
    paymentHash: "0xabc",
    isDemo: true,
    settledAt,
    balanceAfter: 2_941.5e8,
  };
  const html = noteHTML(payout);
  assert.match(html, /<dt>Left in channel<\/dt><dd>2,941\.5 CKB<\/dd>/);
  assert.match(html, /<time datetime="2026-12-16T05:52:00\.000Z">/);
  // Pages show the visitor's own time zone; UTC here, so the check holds anywhere.
  assert.match(when(settledAt, "UTC"), /^Dec 16, 2026, 5:52\sAM UTC$/);
  // Payouts from before the balance was kept show none, rather than today's.
  assert.doesNotMatch(noteHTML({ ...payout, balanceAfter: null }), /Left in channel/);
});
