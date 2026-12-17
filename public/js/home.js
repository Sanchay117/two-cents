// Home page: the sample report with a real "approve and pay" button,
// live numbers, and the latest payouts.
import {
  $,
  $$,
  ago,
  api,
  countTo,
  esc,
  explorerTx,
  initChrome,
  keepSamplePayout,
  millis,
  money,
  noteHTML,
  reportHTML,
  sampleActionsHTML,
  short,
  waveBand,
} from "/js/lib.js";

initChrome();
$("[data-hero-band]").innerHTML = waveBand({ lines: 18, amp: 58, height: 170, wavelength: 280 });

let overview;

async function load() {
  try {
    overview = await api("overview");
  } catch (err) {
    $("#proof").innerHTML = `<span class="dot off"></span> ${esc(err.message)}`;
    $("#sample-slip").innerHTML = `<div class="slip"><p class="error">${esc(err.message)}</p></div>`;
    for (const stat of $$("[data-stat]")) stat.textContent = "-";
    return;
  }
  renderProof();
  renderSample();
  renderNumbers();
}

function renderProof() {
  const { asset, channel, medianMs, fastestMs, slowestMs, nodesOnline, timesSince, timedPayouts = overview.payouts } = overview;
  // Visitors hold their own receipt up against the median, so say what it covers and how far times spread.
  const n = `${timedPayouts.toLocaleString("en-US")} ${timedPayouts === 1 ? "payout" : "payouts"}`;
  // The live site counts from its move to its server (TIMES_SINCE): its first payouts ran on a laptop.
  const counted = timesSince
    ? `the ${n} on this server since ${new Date(timesSince).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`
    : `${n} so far`;
  const spread =
    timedPayouts > 1 && fastestMs != null && slowestMs != null
      ? `That's the middle of ${counted}, including demos. The fastest took ${millis(fastestMs)}, the slowest ${millis(slowestMs)}.`
      : `Based on ${counted}, including demos.`;
  const timing = medianMs == null ? "" : ` · ${medianMs.toLocaleString("en-US")}&nbsp;ms median<br>
    ${spread}`;
  $("#proof").innerHTML = !nodesOnline
    ? `<span class="dot off"></span> The Fiber nodes are offline right now, so payouts will fail.`
    : channel?.state !== "ChannelReady"
      ? `<span class="dot off"></span> Fiber nodes online, but the ${esc(asset)} payout channel isn't open yet, so payouts will fail.`
      : `<span class="dot"></span><span>Fiber nodes online${timing}</span>`;
}

const sampleActions = (paid) => {
  const { report, demoAmount } = overview.sample;
  return sampleActionsHTML({ tester: report.tester, amount: demoAmount, asset: overview.asset, paid });
};

function renderSample() {
  const { test, report } = overview.sample;
  // The sample has no real submission time, so none is shown.
  $("#sample-slip").innerHTML = reportHTML({ ...report, submittedAt: null }, test, { tag: "Sample report", actions: sampleActions() });
}

// The big button before the first payment, or the small "again" link after it.
$("#sample-slip").addEventListener("click", (event) => {
  const trigger = event.target.closest("[data-pay]");
  if (trigger && !trigger.disabled) pay(trigger);
});

async function pay(trigger) {
  const label = trigger.textContent;
  trigger.disabled = true;
  trigger.textContent = "Paying over Fiber…";
  $("#pay-status").textContent = "";
  let paid;
  try {
    paid = await api("demo/pay", {});
  } catch (err) {
    $("#pay-status").innerHTML = `<span class="error">${esc(err.message)}</span>`;
    trigger.textContent = label;
    trigger.disabled = false;
    return;
  }
  $("#sample-slip .slip-actions").innerHTML = sampleActions(paid);
  const slot = $("#sample-slip .slip-receipt");
  slot.innerHTML = noteHTML(paid.payout);
  slot.scrollIntoView({ behavior: "smooth", block: "nearest" });
  // The founder's page for this test (/t/sample) shows it as paid in this browser too.
  const { report } = overview.sample;
  const { id, amount, settleMs, paymentHash } = paid.payout;
  keepSamplePayout(report.id, { id, amount, settleMs, paymentHash });
  try {
    overview = await api("overview");
    renderProof();
    renderNumbers();
  } catch {
    // The payment went through; the numbers catch up on the next visit.
  }
}

// Payouts already listed, so a new one can slide in.
const listed = new Set();

function renderNumbers() {
  const o = overview;
  const stat = (key) => $(`[data-stat="${key}"]`);
  // The first numbers are shown as they are; later ones (after a payout here)
  // count up from them.
  const show = (key, n, options) => {
    const el = stat(key);
    el.dataset.value ??= n;
    countTo(el, n, options);
  };
  // The label under a number follows it: "1 app posted", "2 apps posted".
  const label = (key, n, one, many) => (stat(key).nextElementSibling.textContent = n === 1 ? one : many);
  show("realTests", o.realTests);
  label("realTests", o.realTests, "app posted for testing", "apps posted for testing");
  show("testersPaid", o.testersPaid);
  label("testersPaid", o.testersPaid, "tester paid for a real report", "testers paid for real reports");
  if (o.medianMs != null) show("median", o.medianMs, { suffix: " ms" });
  else stat("median").textContent = "none yet";
  // Counted over the same stretch as the median, so the two lines agree.
  const since = o.timesSince
    ? ` since ${new Date(o.timesSince).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`
    : "";
  show("demo", o.demoPayouts);
  label("demo", o.demoPayouts, `demo payout${since}`, `demo payouts${since}`);

  const c = o.channel;
  $("#channel-line").innerHTML = c
    ? `The payout channel has ${money(c.payerBalance, c.asset)} left to pay out. It was opened on chain in transaction <a class="mono" href="${explorerTx(c.fundingTx)}" target="_blank" rel="noopener">${short(c.fundingTx)}</a>.`
    : "";

  const isNew = (p) => listed.size > 0 && !listed.has(p.id);
  const what = (p) =>
    p.test && p.test.id !== "sample"
      ? `${esc(p.test.appName)}${p.test.isSample ? " (sample test)" : ""}`
      : "demo payout";
  $("#feed").innerHTML =
    o.recent
      .map(
        (p) => `
      <a href="/p/${esc(p.id)}"${isNew(p) ? ' class="fresh"' : ""}>
        <span class="amt">${money(p.amount, p.asset)}</span>
        <span>${esc(p.tester)} <span class="muted">· ${what(p)}</span></span>
        <span class="ms">${millis(p.settleMs)} · ${esc(ago(p.settledAt))}</span>
      </a>`,
      )
      .join("") || `<p class="empty">No payouts yet. Approve the sample report above to make the first one.</p>`;
  for (const p of o.recent) listed.add(p.id);
}

load();
