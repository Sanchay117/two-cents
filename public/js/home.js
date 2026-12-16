// Home page: the sample report with a real "approve and pay" button,
// live numbers, and the latest payouts.
import { $, ago, api, countTo, esc, explorerTx, initChrome, millis, money, noteHTML, reportHTML, short, waveBand } from "/js/lib.js";

initChrome();
$("[data-hero-band]").innerHTML = waveBand({ lines: 18, amp: 58, height: 170, wavelength: 280 });

let overview;

async function load() {
  try {
    overview = await api("overview");
  } catch (err) {
    $("#proof").innerHTML = `<span class="dot off"></span> ${esc(err.message)}`;
    $("#sample-slip").innerHTML = `<div class="slip"><p class="error">${esc(err.message)}</p></div>`;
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

function renderSample() {
  const { test, report, demoAmount } = overview.sample;
  const actions = `
    <button class="btn copper" id="pay" type="button">Approve and pay ${money(demoAmount, overview.asset)}</button>
    <p class="pay-status" id="pay-status">You're the founder here: approving pays the sample tester, ${esc(report.tester)}, with a real Fiber payment on CKB testnet. No sign-up.</p>
    <p class="small"><a href="/t/sample">See the founder's page for this test</a>, with three more reports and the flags that catch rushed ones.</p>`;
  // The sample has no real submission time, so none is shown.
  $("#sample-slip").innerHTML = reportHTML({ ...report, submittedAt: null }, test, { tag: "Sample report", actions });
  $("#pay").addEventListener("click", pay);
}

async function pay() {
  const button = $("#pay");
  const status = $("#pay-status");
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Paying over Fiber…";
  status.textContent = "";
  try {
    const { payout, before, after } = await api("demo/pay", {});
    const slot = $("#sample-slip .slip-receipt");
    slot.innerHTML = noteHTML(payout, after);
    status.innerHTML = before && after
      ? `Paid. Two Cents' side of the channel went from ${money(before.payerBalance, before.asset)} to ${money(after.payerBalance, after.asset)}.`
      : "Paid.";
    button.textContent = `Pay another ${money(payout.amount, payout.asset)}`;
    slot.scrollIntoView({ behavior: "smooth", block: "nearest" });
    overview = await api("overview");
    renderProof();
    renderNumbers();
  } catch (err) {
    status.innerHTML = `<span class="error">${esc(err.message)}</span>`;
    button.textContent = label;
  } finally {
    button.disabled = false;
  }
}

// The numbers count up the first time they're on screen.
let countWhenSeen = null;
// Payouts already listed, so a new one can slide in.
const listed = new Set();

function renderNumbers() {
  const o = overview;
  const stat = (key) => $(`[data-stat="${key}"]`);
  // The label under a number follows it: "1 app posted", "2 apps posted".
  const label = (key, n, one, many) => (stat(key).nextElementSibling.textContent = n === 1 ? one : many);
  const count = () => {
    countTo(stat("realTests"), o.realTests);
    label("realTests", o.realTests, "app posted for testing", "apps posted for testing");
    countTo(stat("testersPaid"), o.testersPaid);
    label("testersPaid", o.testersPaid, "tester paid for a real report", "testers paid for real reports");
    if (o.medianMs != null) countTo(stat("median"), o.medianMs, { suffix: " ms" });
    else stat("median").textContent = "none yet";
    countTo(stat("demo"), o.payouts - o.realPayouts);
    label("demo", o.payouts - o.realPayouts, "demo payout made by visitors", "demo payouts made by visitors");
  };
  const stats = $(".stats");
  if (stats.classList.contains("waiting")) {
    if (!countWhenSeen) stats.addEventListener("revealed", () => countWhenSeen(), { once: true });
    countWhenSeen = count;
  } else {
    count();
  }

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
