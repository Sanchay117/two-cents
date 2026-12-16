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
  // A no-break space ( ) keeps "ms" on the number's line on a phone.
  assert.equal(millis(3776), "3,776 ms");
  assert.equal(millis(96), "96 ms");
  assert.equal(millis(null), "? ms");
  // A page that prints a settle time itself shows "3776 ms" again.
  for (const file of readdirSync(JS).filter((f) => f.endsWith(".js"))) {
    const source = readFileSync(JS + file, "utf8");
    assert.doesNotMatch(source, /settleMs[^`]*?\}\s*ms\b/, `${file} prints a settle time without millis()`);
  }
});
