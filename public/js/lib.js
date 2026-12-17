// Shared helpers for every Two Cents page: API calls, formatting, the
// engraved patterns (drawn as SVG, no image files), and the pieces of UI
// that more than one page shows: a tester's report and a payout note.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

// ---------- API ----------

export async function api(path, body) {
  const init =
    body === undefined
      ? {}
      : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  let res;
  try {
    res = await fetch(`/api/${path}`, init);
  } catch {
    throw new Error("Can't reach Two Cents right now. Check your connection and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status}).`);
  return data;
}

// ---------- formatting ----------

// Amounts come from the server in shannons. 1 CKB = 100,000,000 shannons.
export function ckb(shannons, maxDigits = 2) {
  return (Number(shannons || 0) / 1e8).toLocaleString("en-US", { maximumFractionDigits: maxDigits });
}

// Any payout amount. CKB, RUSD and cWBTC all come in 1/100,000,000ths.
// Each shows its own decimal places, [at least, at most]: RUSD is a dollar
// stablecoin, so it always shows cents ("0.25 RUSD"), and cWBTC payouts are
// small fractions ("0.0002 cWBTC"). A fee can ask for more places.
const PLACES = { CKB: [0, 2], RUSD: [2, 2], cWBTC: [0, 4] };
export function num(units, asset = "CKB", maxDigits = 0) {
  const [least, most] = PLACES[asset] ?? [0, 8];
  return (Number(units || 0) / 1e8).toLocaleString("en-US", {
    minimumFractionDigits: least,
    maximumFractionDigits: Math.max(least, most, maxDigits),
  });
}
export const money = (units, asset = "CKB", maxDigits = 0) => `${num(units, asset, maxDigits)} ${asset}`;

export function duration(seconds) {
  if (seconds === null || seconds === undefined) return "unknown";
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return m ? `${m} min ${s} s` : `${s} s`;
}

// How long a payment took to settle, grouped like the amounts: "3,776 ms".
// The no-break space keeps "ms" on the number's line when a sentence wraps.
export function millis(ms) {
  if (ms === null || ms === undefined) return "?\u00a0ms";
  return `${Number(ms).toLocaleString("en-US")}\u00a0ms`;
}

export function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

// When a payment settled, in the visitor's own time zone unless one is given:
// "Dec 16, 2026, 11:22 AM GMT+5:30".
export function when(ms, timeZone) {
  return new Date(ms).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  });
}

export const short = (hash, head = 10, tail = 6) => (hash ? `${hash.slice(0, head)}…${hash.slice(-tail)}` : "");
export const explorerTx = (hash) => `https://testnet.explorer.nervos.org/transaction/${hash}`;

// What the tester is using, sent with each report: "Android phone, 393 px wide".
export function deviceLabel() {
  const ua = navigator.userAgent;
  const kind = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? /Mobile/.test(ua)
          ? "Android phone"
          : "Android tablet"
        : /Mac/.test(ua)
          ? "Mac"
          : /Windows/.test(ua)
            ? "Windows PC"
            : /Linux/.test(ua)
              ? "Linux PC"
              : "Unknown device";
  return `${kind}, ${window.innerWidth} px wide`;
}

// Sizes a text box to its text, so a long answer can be read whole on a phone
// instead of scrolling inside the box. It's let go to "auto" first so it can
// shrink again; CSS min-height still sets the smallest it gets.
export function fitToText(box) {
  box.style.height = "auto";
  box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
}

// ---------- page chrome ----------

// The visitor's random name ("Stranger HXNR") and balance, fetched once per
// page. refreshMe() fetches it again, after the visitor is paid.
let mePromise;
export const me = () => (mePromise ??= api("me"));
export function refreshMe() {
  mePromise = null;
  fillMe();
}

// Fills every [data-me] element with the visitor's name, [data-wallet] with
// their balance, and [data-asset] with what Two Cents pays in (CKB, RUSD or
// cWBTC). Elements marked data-when-asset="RUSD" only show while payouts are
// in RUSD. Call it again after rendering new markup that contains one.
export function fillMe(root = document) {
  me()
    .then((person) => {
      for (const el of $$("[data-me]", root)) el.textContent = person.handle;
      // All the decimals: after a withdrawal's fees, rounding would overstate it.
      for (const el of $$("[data-wallet]", root)) el.textContent = money(person.balance, person.asset, 8);
      const waiting = person.postedTests.reduce((sum, t) => sum + t.waiting, 0);
      for (const el of $$(".review-count", root)) {
        el.hidden = waiting === 0;
        el.textContent = waiting > 99 ? "99+" : String(waiting);
        el.title = `${waiting} to review`;
      }
      for (const el of $$("[data-review-link]", root)) {
        el.hidden = waiting === 0;
        el.textContent = `Review ${waiting} ${waiting === 1 ? "report" : "reports"} on your tests →`;
      }
      for (const el of $$("[data-asset]", root)) el.textContent = person.asset;
      for (const el of $$("[data-when-asset]", root)) el.hidden = el.dataset.whenAsset !== person.asset;
    })
    .catch(() => {});
}

// Puts the visitor's name in the header, draws the footer band, and sets up
// the scroll animations.
export function initChrome() {
  fillMe();
  // Back can restore a page from before a review was approved or declined.
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) refreshMe();
  });
  for (const link of $$(".nav a")) {
    if (link.pathname === location.pathname) link.setAttribute("aria-current", "page");
  }
  for (const el of $$("[data-band]")) el.innerHTML = waveBand({ lines: 16, amp: 34, height: 120 });
  reveal();
}

// ---------- motion ----------

// Visitors whose system asks for less motion get none.
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// Parts of a page come in as they scroll into view. Anything already on
// screen when the page loads is left alone, so nothing visible blinks out.
//   data-reveal="rise"     the element fades up
//   data-reveal="stagger"  its children fade up one after another
//   data-reveal="wipe"     it is uncovered left to right, like a print being pulled
let watcher;
export function reveal(root = document) {
  if (calm() || !("IntersectionObserver" in window)) return;
  watcher ??= new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        watcher.unobserve(target);
        [...target.children].forEach((child, i) => child.style.setProperty("--i", Math.min(i, 8)));
        target.classList.replace("waiting", "shown");
        target.dispatchEvent(new Event("revealed"));
        // After the entrance, children added later (a refreshed list) just appear.
        setTimeout(() => (target.dataset.reveal = "done"), 1600);
      }
    },
    { rootMargin: "0px 0px -8% 0px" },
  );
  for (const el of $$("[data-reveal]", root)) {
    if (el.matches(".waiting, .shown")) continue;
    if (el.getBoundingClientRect().top < innerHeight * 0.92) continue;
    el.classList.add("waiting");
    watcher.observe(el);
  }
}

// Counts a number on the page from what it shows now up to `to`.
export function countTo(el, to, { suffix = "", ms = 900 } = {}) {
  const from = Number(el.dataset.value || 0);
  el.dataset.value = to;
  const show = (n) => (el.textContent = `${n.toLocaleString("en-US")}${suffix}`);
  const run = (el.countRun = (el.countRun || 0) + 1);
  if (calm() || from === to) return show(to);
  const start = performance.now();
  const step = (now) => {
    if (el.countRun !== run) return; // a newer count took over
    const t = Math.min(1, (now - start) / ms);
    show(t === 1 ? to : Math.round(from + (to - from) * (1 - (1 - t) ** 3)));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---------- engraved patterns ----------

// Cheque-style security lines: a band of sine waves, each shifted a little,
// with an amplitude that swells and shrinks along the band.
export function waveBand({ width = 1200, height = 120, lines = 14, amp = 26, wavelength = 230, step = 4 } = {}) {
  let paths = "";
  for (let i = 0; i < lines; i++) {
    const phase = (i / lines) * Math.PI * 2;
    let d = "";
    for (let x = 0; x <= width; x += step) {
      const swell = 0.5 + 0.5 * Math.sin((x / width) * Math.PI * 3 + i * 0.12);
      const y = height / 2 + amp * swell * Math.sin((x / wavelength) * Math.PI * 2 + phase);
      d += `${x ? "L" : "M"}${x} ${y.toFixed(1)}`;
    }
    paths += `<path d="${d}" vector-effect="non-scaling-stroke"/>`;
  }
  return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="0.7">${paths}</g></svg>`;
}

// A woven mesh of braided waves, like the background print on a banknote.
export function meshField({ width = 640, height = 320, rows = 11, amp = 8, wavelength = 52 } = {}) {
  const gap = height / rows;
  let d = "";
  for (let r = 0; r <= rows; r++) {
    for (let j = 0; j < 3; j++) {
      const phase = (j / 3) * Math.PI * 2 + r * 0.8;
      for (let x = 0; x <= width; x += 4) {
        const y = r * gap + amp * Math.sin((x / wavelength) * Math.PI * 2 + phase);
        d += `${x ? "L" : "M"}${x} ${y.toFixed(1)}`;
      }
    }
  }
  return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"><path d="${d}" fill="none" stroke="currentColor" stroke-width="0.6"/></svg>`;
}

// ---------- a tester's report ----------

// `actions` is HTML for the bottom of the slip (buttons, or a paid line).
export function reportHTML(report, test, { tag = "Report", actions = "", id } = {}) {
  const flags = (report.flags || []).map((f) => `<li>${esc(f)}</li>`).join("");
  const qa = test.tasks
    .map(
      (task, i) => `
      <div class="qa">
        <div class="q">Task ${i + 1}: ${esc(task)}</div>
        <div class="a">${esc(report.answers[i])}</div>
      </div>`,
    )
    .join("");
  return `
    <article class="slip" ${id ? `id="${esc(id)}"` : ""}>
      <div class="slip-top">
        <span class="tag">${esc(tag)}</span>
        <span class="small muted">${report.submittedAt ? esc(ago(report.submittedAt)) : ""}</span>
      </div>
      <h3>${esc(report.tester)} tested ${esc(test.appName)}</h3>
      <div class="meta">
        <span>Took ${esc(duration(report.secondsSpent))}</span>
        <span>${esc(report.device || "unknown device")}</span>
        <span>${esc(money(test.reward, test.asset))} reward</span>
      </div>
      ${flags ? `<ul class="flags" aria-label="Things to check">${flags}</ul>` : ""}
      ${qa}
      <div class="confused">
        <div class="q">The one thing that confused or broke</div>
        <div class="a">“${esc(report.confusion)}”</div>
      </div>
      <div class="slip-actions">${actions}</div>
      <div class="slip-receipt" aria-live="polite"></div>
    </article>`;
}

// ---------- the payout note ----------

const MICRO = "TWO CENTS · PAID OVER FIBER NETWORK · CKB TESTNET · NO CASH VALUE · ";

export function noteHTML(payout, { animate = true, link = true } = {}) {
  const test = payout.test;
  const what =
    test && test.id !== "sample"
      ? `for a report on ${esc(test.appName)}${test.isSample ? " (a sample test)" : ""}`
      : payout.isDemo
        ? "for a sample report (a demo payout)"
        : "";
  const asset = payout.asset || "CKB";
  // Kept when the payout was made. Older payouts have none, and today's
  // balance would say nothing about them, so their notes leave it out.
  const left = payout.balanceAfter == null ? null : money(payout.balanceAfter, asset);
  const settled = payout.settledAt
    ? `<p class="note-serial"><span>Settled</span><time datetime="${new Date(payout.settledAt).toISOString()}">${esc(when(payout.settledAt))}</time></p>`
    : "";
  return `
    <article class="note${animate ? " printing" : ""}" aria-label="Payout receipt">
      <div class="note-inner">
        <div class="note-mesh">${meshField()}</div>
        <div class="note-micro" aria-hidden="true">${MICRO.repeat(6)}</div>
        <div class="note-head"><span>Two Cents payout note</span><span>${payout.isDemo ? "Demo" : "CKB testnet"}</span></div>
        <div class="note-body">
          <div>
            <div class="note-amount"><b>${esc(num(payout.amount, asset))}</b><span>${esc(asset)}</span></div>
            <p class="note-to">Paid to <strong>${esc(payout.tester)}</strong> ${what}.</p>
          </div>
          <div class="note-portrait" aria-hidden="true">
            <img src="/img/hand.webp" alt="" width="321" height="400" decoding="async">
            <div class="stamp${animate ? " thump" : ""}">Paid</div>
          </div>
        </div>
        <dl class="note-facts${left ? "" : " two"}">
          <div><dt>This payout took</dt><dd>${millis(payout.settleMs)}</dd></div>
          <div><dt>Network fee</dt><dd>${esc(money(payout.fee, asset, 8))}</dd></div>
          ${left ? `<div><dt>Left in channel</dt><dd>${esc(left)}</dd></div>` : ""}
        </dl>
        ${settled}
        <p class="note-serial"><span>Payment hash</span>${esc(payout.paymentHash)}</p>
        <div class="note-micro bottom" aria-hidden="true">${MICRO.repeat(6)}</div>
      </div>
    </article>
    ${link ? `<p class="note-link small"><a href="/p/${esc(payout.id)}">Open this receipt</a> · it has its own link you can share.</p>` : ""}`;
}

// ---------- the sample founder page ----------
//
// Kopi Ledger's founder page (/t/sample) is shared by every visitor, so its
// reports stay "waiting" on the server for the next one. The payouts this
// browser made from it are kept here, so the page still shows them as paid
// after a reload. `storage` is for the tests; pages use localStorage.
const SAMPLE_PAID = "two-cents-sample-paid";

export function samplePayouts(storage) {
  try {
    return JSON.parse((storage ?? globalThis.localStorage).getItem(SAMPLE_PAID)) || {};
  } catch {
    return {};
  }
}

export function keepSamplePayout(reportId, payout, storage) {
  try {
    const kept = { ...samplePayouts(storage), [reportId]: payout };
    (storage ?? globalThis.localStorage).setItem(SAMPLE_PAID, JSON.stringify(kept));
  } catch {
    // Storage can be off (some private windows); the page then forgets on reload.
  }
}

export const withSamplePayouts = (reports, paid) =>
  reports.map((r) => (paid[r.id] ? { ...r, status: "paid", payout: paid[r.id] } : r));

// ---------- the home page's sample report ----------
//
// Before paying: one big button. After: a done line takes its place, so a
// second tap where the button was can't pay again by accident. Paying again
// is a small link at the bottom (two testers and a judge tapped twice).
export function sampleActionsHTML({ tester, amount, asset, paid }) {
  const founderPage = `<p class="small"><a href="/t/sample">See the founder's page for this test</a>, with three more reports and the flags that catch rushed ones.</p>`;
  if (!paid) {
    return `
      <button class="btn copper" id="pay" type="button" data-pay>Approve and pay ${money(amount, asset)}</button>
      <p class="pay-status" id="pay-status">You're the founder here: approving pays the sample tester, ${esc(tester)}, with a real Fiber payment on CKB testnet. No sign-up.</p>
      ${founderPage}`;
  }
  const { payout, before, after } = paid;
  const sent = money(payout.amount, payout.asset);
  const done =
    payout.status === "paid"
      ? `<p class="paid-line ok">Paid ${sent} to ${esc(tester)} in ${millis(payout.settleMs)}.</p>`
      : `<p class="paid-line">Sent ${sent} to ${esc(tester)}. Fiber is still settling it.</p>`;
  const moved =
    before && after
      ? `Two Cents' side of the channel went from ${money(before.payerBalance, before.asset)} to ${money(after.payerBalance, after.asset)}.`
      : "";
  return `
    ${done}
    <p class="pay-status" id="pay-status">${moved}</p>
    ${founderPage}
    <p class="small"><button class="link-btn" type="button" data-pay>Pay ${money(amount, asset)} again</button></p>`;
}
