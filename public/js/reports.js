import { $, ago, esc, initChrome, me, refreshMe } from "/js/lib.js";

initChrome();

function row(t) {
  const total = `${t.reports} ${t.reports === 1 ? "report" : "reports"}`;
  const status = t.waiting ? `${t.waiting} to review` : t.reports ? "All reviewed" : "No reports yet";
  const action = t.waiting ? "Review reports" : t.reports ? "View reports" : "Get tester link";
  return `
    <a class="card report-row" href="/t/${esc(t.id)}${t.reports ? "#reports" : ""}">
      <div>
        <span class="eyebrow ${t.waiting ? "copper" : "muted"}">${status}</span>
        <h2>${esc(t.appName)}</h2>
        <span class="small muted">Posted ${esc(ago(t.createdAt))} · ${total} · ${t.paid} paid</span>
      </div>
      <span class="btn${t.waiting ? "" : " ghost"}">${action} →</span>
    </a>`;
}

let last;
async function render() {
  const list = $("#posted-tests");
  try {
    const { postedTests } = await me();
    // Leave the links and keyboard focus in place while nothing has changed.
    const key = JSON.stringify(postedTests);
    if (key === last) return;
    last = key;
    list.innerHTML = postedTests.length
      ? postedTests.map(row).join("")
      : `<div class="card stack">
          <h2>No tests posted from this browser.</h2>
          <p>When someone sends feedback on your test, it will appear here.</p>
          <a class="btn" href="/new">Post a test</a>
        </div>`;
  } catch (err) {
    if (!last) list.innerHTML = `<p class="error">${esc(err.message)} <a href="/reports">Try again</a></p>`;
  }
}

render();
setInterval(() => {
  if (document.hidden) return;
  refreshMe();
  render();
}, 15000);
window.addEventListener("pageshow", (e) => {
  if (e.persisted) render();
});
