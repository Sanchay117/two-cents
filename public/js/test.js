// One test, seen two ways:
// - by the person who posted it: incoming reports, with "approve and pay";
// - by anyone else: open the app, do the tasks, send a report, get paid.
// Kopi Ledger's founder page is open to everyone, and its approvals are demo
// payouts. Sample tests of real apps are approved as soon as a report is sent.
import {
  $,
  $$,
  ago,
  api,
  deviceLabel,
  esc,
  fillMe,
  fitToText,
  initChrome,
  keepSamplePayout,
  millis,
  money,
  noteHTML,
  num,
  refreshMe,
  reportHTML,
  samplePayouts,
  withSamplePayouts,
} from "/js/lib.js";

initChrome();

const id = location.pathname.split("/").pop();
// /t/<id>?preview shows a founder their own test as testers see it.
const preview = new URLSearchParams(location.search).has("preview");
let state;

async function load() {
  try {
    state = await api(`tests/${id}`);
  } catch (err) {
    $("#page").innerHTML = `
      <section class="page-head"><div class="wrap">
        <h1>Can't open this test</h1>
        <p class="error">${esc(err.message)}</p>
        <p><a href="/tests">See the tests that are open</a></p>
      </div></section>`;
    return;
  }
  document.title = `${state.test.appName} · Two Cents`;
  // The sample founder page is shared, so the server keeps its reports
  // waiting; the ones this browser paid show as paid (see lib.js).
  if (state.isSampleFounder) state.reports = withSamplePayouts(state.reports, samplePayouts());
  if ((state.isOwner && !preview) || state.isSampleFounder) renderOwner();
  else renderTester();
}

function head(eyebrow) {
  const t = state.test;
  // Kopi Ledger's link goes nowhere, so it isn't shown.
  const link = state.isSampleFounder
    ? ""
    : `<p class="small"><a href="${esc(t.appUrl)}" target="_blank" rel="noopener">${esc(t.appUrl)}</a></p>`;
  return `
    <section class="page-head"><div class="wrap">
      <p class="eyebrow">${eyebrow}</p>
      <h1>${esc(t.appName)}</h1>
      <p class="lede">${esc(t.pitch)}</p>
      ${link}
    </div></section>`;
}

// ---------- the founder's view ----------

function renderOwner() {
  const t = state.test;
  const sample = state.isSampleFounder;
  const link = `${location.origin}/t/${t.id}`;
  const reviewing = !sample && state.reports.length > 0;
  const posted = !sample && !reviewing && new URLSearchParams(location.search).has("posted");
  const share = `
        <div class="card stack" id="share">
          <p class="eyebrow">Link for testers</p>
          <div class="share">
            <input readonly value="${esc(link)}" aria-label="Link for testers">
            <button class="btn ghost" type="button" id="copy">Copy</button>
          </div>
          <p class="small"><a href="/t/${esc(t.id)}?preview">See the page testers get</a></p>
        </div>`;
  // Put sharing first until there is feedback. Keep the slips in place
  // when new answers arrive so someone reading one doesn't lose their spot.
  $("#page").innerHTML = `
    ${head(sample ? "Sample founder page" : `Your test · posted ${esc(ago(t.createdAt))}`)}
    <section class="tight"><div class="wrap two-col">
      <div class="stack">
        ${sample ? `<p class="notice">This is what a founder sees after posting a test. Kopi Ledger is made up and we wrote these four reports, two of them to show the flags. Approving one sends a real ${money(t.reward, t.asset)} Fiber payment from our channel.</p>` : ""}
        ${posted ? `<p class="notice good">Posted. Share the link below. Return to <a href="/reports">Reports</a> in this browser to review feedback.</p>` : ""}
        ${sample || reviewing ? "" : share}
        <div class="stack report-section" id="reports">
          ${sample ? "" : `<div class="slip-top small"><a href="/reports">← All reports</a>
              ${reviewing ? '<a class="share-jump" href="#share">Link for testers ↓</a>' : ""}
            </div>
            <h2>Reports for ${esc(t.appName)}</h2>
            <p class="small muted" id="review-summary" aria-live="polite"></p>`}
          <div class="stack" id="report-slips"></div>
        </div>
      </div>
      <aside class="stack">
        ${reviewing ? share : ""}
        <div class="card stack">
          <p class="eyebrow">This test</p>
          <div class="cost">
            <div class="cost-row"><span>Pay per tester</span><b>${money(t.reward, t.asset)}</b></div>
            <div class="cost-row"><span>Spots taken</span><b id="count"></b></div>
            <div class="cost-row"><span>Paid so far</span><b id="paid-total"></b></div>
          </div>
        </div>
        <div class="card stack">
          <p class="eyebrow">The tasks</p>
          <ol class="tasks-list">${t.tasks.map((task) => `<li>${esc(task)}</li>`).join("")}</ol>
        </div>
      </aside>
    </div></section>`;

  $("#copy")?.addEventListener("click", async () => {
    await navigator.clipboard?.writeText(link).catch(() => {});
    $("#copy").textContent = "Copied";
    setTimeout(() => ($("#copy").textContent = "Copy"), 1600);
  });

  $("#reports").addEventListener("click", onReportClick);
  renderReports();
  if (!sample) {
    if (location.hash === "#reports") $("#reports").scrollIntoView();
    setInterval(checkForReports, 8000);
  }
}

function ownerActions(r) {
  const t = state.test;
  if (r.status === "waiting") {
    return `
      <button class="btn copper" type="button" data-approve="${esc(r.id)}">Approve and pay ${money(t.reward, t.asset)}</button>
      <button class="btn ghost" type="button" data-decline="${esc(r.id)}">Decline</button>
      <p class="pay-status"></p>`;
  }
  if (r.status === "paid" && r.payout) {
    return `<p class="paid-line ok">Paid ${money(r.payout.amount, t.asset)} in ${millis(r.payout.settleMs)} · <a href="/p/${esc(r.payout.id)}">receipt</a></p>`;
  }
  return `<p class="paid-line muted">Declined, so the tester wasn't paid.</p>`;
}

function slipFor(r) {
  // Sample reports have no real submission time, so none is shown.
  if (state.isSampleFounder) {
    return reportHTML({ ...r, submittedAt: null }, state.test, { tag: "Sample report", id: `r-${r.id}`, actions: ownerActions(r) });
  }
  return reportHTML(r, state.test, { tag: r.status === "waiting" ? "To review" : r.status, id: `r-${r.id}`, actions: ownerActions(r) });
}

function renderReports() {
  const box = $("#report-slips");
  // Keep the newest submissions first within each group.
  if (!state.isSampleFounder) state.reports.sort((a, b) => Number(b.status === "waiting") - Number(a.status === "waiting"));
  box.innerHTML = state.reports.length
    ? state.reports.map(slipFor).join("")
    : `<div class="empty" id="no-reports">No reports yet. Share the link above with testers. Their answers will appear here automatically.</div>`;
  renderTotals();
}

function renderTotals() {
  const t = state.test;
  const paid = state.reports.filter((r) => r.status === "paid" && r.payout);
  if (!state.isSampleFounder) {
    const waiting = state.reports.filter((r) => r.status === "waiting").length;
    const total = state.reports.length;
    $("#review-summary").textContent = total ? `${waiting} to review · ${total} ${total === 1 ? "report" : "reports"} · ${paid.length} paid` : "";
  }
  // A declined report gives its spot back to the next tester.
  const taken = state.reports.filter((r) => r.status !== "declined").length;
  $("#count").textContent = `${taken} of ${t.slots}`;
  $("#paid-total").textContent = money(paid.reduce((sum, r) => sum + r.payout.amount, 0), t.asset);
}

// New reports are added at the top; slips already on the page stay as they
// are, so a receipt that was just printed doesn't disappear.
async function checkForReports() {
  if (document.hidden) return;
  const fresh = await api(`tests/${id}`).catch(() => null);
  if (!fresh?.reports) return;
  const known = new Set(state.reports.map((r) => r.id));
  const added = fresh.reports.filter((r) => !known.has(r.id));
  if (!added.length) return;
  $("#no-reports")?.remove();
  state.reports = [...added, ...state.reports];
  // The wrapper slides the new slip in (moving the slip itself would draw its
  // hatched shadow on top of it).
  $("#report-slips").insertAdjacentHTML("afterbegin", added.map((r) => `<div class="arrive">${slipFor(r)}</div>`).join(""));
  renderTotals();
  refreshMe();
}

async function onReportClick(event) {
  const approve = event.target.closest("[data-approve]");
  const decline = event.target.closest("[data-decline]");
  if (!approve && !decline) return;
  const reportId = (approve || decline).dataset.approve || (approve || decline).dataset.decline;
  const report = state.reports.find((r) => r.id === reportId);
  const slip = $(`#r-${CSS.escape(reportId)}`);
  const status = slip.querySelector(".pay-status");
  const buttons = $$("button", slip);

  const sample = state.isSampleFounder;
  if (decline && !sample && !confirm("Decline this report? The tester won't be paid.")) return;

  buttons.forEach((b) => (b.disabled = true));
  if (approve) approve.textContent = "Paying over Fiber…";
  status.textContent = "";
  try {
    if (approve) {
      // A sample report stays "waiting" on the server, so the next visitor can
      // approve it too; this browser keeps it as paid.
      const res = sample ? await api("demo/pay", { reportId }) : await api(`reports/${reportId}/approve`, {});
      const payout = res.payout;
      report.status = "paid";
      report.payout = { id: payout.id, amount: payout.amount, settleMs: payout.settleMs, paymentHash: payout.paymentHash };
      if (sample) keepSamplePayout(reportId, report.payout);
      slip.querySelector(".slip-receipt").innerHTML = noteHTML(payout);
    } else {
      if (!sample) await api(`reports/${reportId}/decline`, {});
      report.status = "declined";
    }
    slip.querySelector(".slip-actions").innerHTML = ownerActions(report);
    if (!sample) {
      slip.querySelector(".tag").textContent = report.status;
      refreshMe();
    }
    renderTotals();
  } catch (err) {
    status.innerHTML = `<span class="error">${esc(err.message)}</span>`;
    buttons.forEach((b) => (b.disabled = false));
    if (approve) approve.textContent = `Approve and pay ${money(state.test.reward, state.test.asset)}`;
  }
}

// ---------- the tester's view ----------

const draftKey = `two-cents-draft-${id}`;

function renderTester() {
  const t = state.test;
  // A sample test has no founder: it pays as soon as the report is sent.
  const auto = t.isSample;
  const eyebrow = auto ? "Sample test" : state.isOwner ? "Your test, as testers see it" : "Take this test";
  // The pay is in the eyebrow too, since a phone shows the pay card after the tasks.
  $("#page").innerHTML = `
    ${head(`${eyebrow} · pays ${money(t.reward, t.asset)}`)}
    <section class="tight"><div class="wrap two-col">
      <div class="stack" id="main"></div>
      <aside class="stack">
        <div class="card hatched stack">
          <div class="big-number">${num(t.reward, t.asset)} <span class="small">${esc(t.asset)}</span></div>
          <p class="small muted">${auto ? "paid to you over Fiber as soon as you send your report" : `paid to you over Fiber when ${esc(t.owner)} approves your report`}</p>
          <div class="cost">
            ${auto ? "" : `<div class="cost-row"><span>Spots left</span><b id="spots">${t.slotsLeft} of ${t.slots}</b></div>`}
            <div class="cost-row"><span>Testing as</span><b data-me>you</b></div>
          </div>
        </div>
        ${auto ? `<p class="notice small">Two Cents posted this sample so you can try being a tester; the makers of ${esc(t.appName)} didn't ask for it. Reports here are approved automatically. On a real test, the founder reads yours first.</p>` : ""}
      </aside>
    </div></section>`;
  fillMe($("#page"));
  renderTesterMain();
  if (location.hash === "#reports" && !state.isOwner) {
    $("#main").insertAdjacentHTML("afterbegin", `<p class="notice">Only the person who posted this test can see all the reports. Open <a href="/reports">Reports</a> in the browser profile you used to post it.</p>`);
  }
}

function renderTesterMain() {
  const t = state.test;
  const main = $("#main");
  const tasks = `<ol class="tasks-list">${t.tasks.map((task) => `<li>${esc(task)}</li>`).join("")}</ol>`;

  if (state.myReport) return renderMyReport();
  if (t.slotsLeft <= 0) {
    main.innerHTML = `<div class="notice">This test is full. <a href="/tests">Pick another one</a>.</div>`;
    return;
  }
  if (state.isOwner) {
    // A founder previewing their own test: the same steps, but the button only explains itself.
    main.innerHTML = `
      <p class="notice">This is the page testers get. You can't take your own test. <a href="/t/${esc(t.id)}#reports">Back to your reports</a></p>
      <div class="card hatched stack">
        <p class="eyebrow">Step 1 of 2</p>
        <h3>Open the app and try these</h3>
        ${tasks}
        <p class="muted">It opens in a new tab and a timer starts. Go at your own pace, and don't look for help: getting confused is the useful part.</p>
        <button class="btn" type="button" id="start">Open ${esc(t.appName)} and start</button>
        <p class="small muted" id="error" role="status"></p>
      </div>`;
    $("#start").addEventListener("click", () => {
      $("#error").textContent = "A tester who presses this gets your app in a new tab, and their timer starts.";
    });
    return;
  }
  if (!state.startedAt) {
    main.innerHTML = `
      <div class="card hatched stack">
        <p class="eyebrow">Step 1 of 2</p>
        <h3>Open the app and try these</h3>
        ${tasks}
        <p class="muted">It opens in a new tab and a timer starts. Go at your own pace, and don't look for help: getting confused is the useful part.</p>
        <button class="btn" type="button" id="start">Open ${esc(t.appName)} and start</button>
        <p class="error" id="error" role="alert"></p>
      </div>
      <div class="card stack">
        <p class="eyebrow">Step 2 of 2</p>
        <h3>Say what happened</h3>
        <p class="muted">A line or two for each task, plus the one thing that confused or broke.</p>
      </div>`;
    $("#start").addEventListener("click", start);
    return;
  }
  renderForm();
}

async function start() {
  // Open the tab inside the click, or the browser may block it as a pop-up.
  window.open(state.test.appUrl, "_blank", "noopener");
  try {
    const { startedAt } = await api(`tests/${id}/start`, {});
    state.startedAt = startedAt;
    renderForm();
  } catch (err) {
    $("#error").textContent = err.message;
  }
}

// The answer boxes grow with their text (see renderForm); a turned phone wraps
// the text differently, so they're fitted again.
addEventListener("resize", () => $$("textarea[data-fit]").forEach(fitToText));

let timerHandle;
function renderForm() {
  const t = state.test;
  const draft = JSON.parse(localStorage.getItem(draftKey) || "{}");
  $("#main").innerHTML = `
    <form class="form card" id="report" novalidate>
      <div class="slip-top">
        <p class="eyebrow">Step 2 of 2 · say what happened</p>
        <span class="timer" id="timer" aria-label="Time since you opened the app">0:00</span>
      </div>
      <p class="small"><a href="${esc(t.appUrl)}" target="_blank" rel="noopener">Open ${esc(t.appName)} again</a></p>
      ${t.tasks
        .map(
          (task, i) => `
        <label>Task ${i + 1}: ${esc(task)} <span class="hint">Did it work? What did you try?</span>
          <textarea name="answer" data-fit maxlength="1000" required>${esc(draft.answers?.[i] || "")}</textarea>
        </label>`,
        )
        .join("")}
      <label>The one thing that confused or broke <span class="hint">What you expected, and what happened instead.</span>
        <textarea name="confusion" data-fit maxlength="1000" required>${esc(draft.confusion || "")}</textarea>
      </label>
      <p class="small muted">Sent with your report: how long you took, and your screen (<span class="mono">${esc(deviceLabel())}</span>).</p>
      <p class="error" id="error" role="alert"></p>
      <button class="btn" type="submit">Send report</button>
    </form>`;

  const form = $("#report");
  form.addEventListener("input", (event) => {
    if (event.target.matches("textarea[data-fit]")) fitToText(event.target);
    const f = new FormData(form);
    localStorage.setItem(draftKey, JSON.stringify({ answers: f.getAll("answer"), confusion: f.get("confusion") }));
  });
  // A saved draft can already be long, so each box fits its text from the start.
  $$("textarea[data-fit]", form).forEach(fitToText);
  form.addEventListener("submit", send);

  clearInterval(timerHandle);
  const tick = () => {
    const s = Math.max(0, Math.floor((Date.now() - state.startedAt) / 1000));
    $("#timer").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  tick();
  timerHandle = setInterval(tick, 1000);
}

async function send(event) {
  event.preventDefault();
  const form = event.target;
  const f = new FormData(form);
  const button = form.querySelector("button[type=submit]");
  $("#error").textContent = "";
  button.disabled = true;
  button.textContent = "Sending…";
  try {
    state.myReport = await api(`tests/${id}/report`, {
      answers: f.getAll("answer"),
      confusion: f.get("confusion"),
      device: deviceLabel(),
    });
    // A sample report still waiting has a slow payment, which could yet fail
    // and drop the report, so its answers are kept until it's paid.
    if (!(state.test.isSample && state.myReport.status === "waiting")) localStorage.removeItem(draftKey);
    clearInterval(timerHandle);
    state.test.slotsLeft = Math.max(0, state.test.slotsLeft - 1);
    const spots = $("#spots");
    if (spots) spots.textContent = `${state.test.slotsLeft} of ${state.test.slots}`;
    if (state.myReport.status === "paid") refreshMe(); // the header shows the new balance
    renderMyReport();
  } catch (err) {
    $("#error").textContent = err.message;
    button.disabled = false;
    button.textContent = "Send report";
  }
}

let pollHandle;
async function renderMyReport() {
  const t = state.test;
  const r = state.myReport;
  let top;
  if (r.status === "waiting" && t.isSample) {
    // A sample report waits only while its payment is slow to settle. If the
    // payment fails, the report is dropped and the form comes back.
    top = `<div class="notice">Sent. The payout is taking longer than usual. This page checks every few seconds and shows it once Fiber confirms it.</div>`;
  } else if (r.status === "waiting") {
    top = `<div class="notice">Sent. ${esc(t.owner)} will read your report, and you're paid ${money(t.reward, t.asset)} the moment they approve it. This page checks for that every few seconds, and <a href="/wallet">your page</a> keeps your balance.</div>`;
  } else if (r.status === "paid") {
    top = t.isSample
      ? `<div class="notice good">Approved automatically, since this is a sample test. You were paid over Fiber, and <a href="/wallet">your page</a> keeps your balance.</div><div id="my-note"></div>`
      : `<div class="notice good">${esc(t.owner)} approved your report. You were paid over Fiber.</div><div id="my-note"></div>`;
  } else {
    top = `<div class="notice">${esc(t.owner)} declined this report, so it wasn't paid.</div>`;
  }
  // The rushed or copied flags are for the founder, so the tester doesn't see them.
  $("#main").innerHTML = `${top}${reportHTML({ ...r, flags: [] }, t, { tag: "Your report" })}`;

  if (r.status === "paid" && r.payout) {
    const { payout } = await api(`payouts/${r.payout.id}`).catch(() => ({}));
    if (payout) $("#my-note").innerHTML = noteHTML(payout);
  }
  clearInterval(pollHandle);
  if (r.status === "waiting") pollHandle = setInterval(checkMyReport, 6000);
}

async function checkMyReport() {
  if (document.hidden) return;
  const fresh = await api(`tests/${id}`).catch(() => null);
  if (fresh && !fresh.myReport && state.test.isSample) {
    // The slow payment failed and the report was dropped: back to the form.
    clearInterval(pollHandle);
    state.myReport = null;
    renderForm();
    $("#error").textContent =
      "The payout didn't go through, so your report wasn't saved. Your answers are still here, so you can send it again.";
    return;
  }
  if (fresh?.myReport && fresh.myReport.status !== state.myReport.status) {
    state.myReport = fresh.myReport;
    if (state.myReport.status === "paid") {
      localStorage.removeItem(draftKey);
      refreshMe();
    }
    renderMyReport();
  }
}

load();
