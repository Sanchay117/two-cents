// Your page: what you've earned, what's waiting, and the tests you posted.
import { $, ago, api, esc, fillMe, initChrome, money, num } from "/js/lib.js";

initChrome();

function block(title, rows, empty) {
  return `
    <div class="stack">
      <h3>${title}</h3>
      <div class="list-rows">${rows.length ? rows.join("") : `<div class="row muted">${empty}</div>`}</div>
    </div>`;
}

try {
  const w = await api("wallet");
  // One line per currency: amounts in different currencies never add up together.
  const balances = Object.entries(w.balances);
  $("#balance").innerHTML = balances.length
    ? balances.map(([asset, units]) => `<div>${num(units, asset)} <span class="small">${esc(asset)}</span></div>`).join("")
    : `0 <span class="small" data-asset>CKB</span>`;
  fillMe($("#balance"));
  const paid = w.payouts.map(
    (p) => `
      <a href="/p/${esc(p.id)}">
        <span>${esc(p.test?.appName || "A test")} <span class="muted small">· ${p.test?.isSample ? "sample · " : ""}${esc(ago(p.settledAt))}</span></span>
        <span class="right">+${money(p.amount, p.asset)} · ${esc(p.settleMs)} ms</span>
      </a>`,
  );
  const waiting = w.waiting.map(
    (r) => `
      <div class="row">
        <span>${esc(r.app_name)} <span class="muted small">· sent ${esc(ago(r.submitted_at))}</span></span>
        <span class="right">${money(r.reward, r.asset)} when approved</span>
      </div>`,
  );
  const mine = w.myTests.map(
    (t) => `
      <a href="/t/${esc(t.id)}">
        <span>${esc(t.appName)} <span class="muted small">· posted ${esc(ago(t.createdAt))}</span></span>
        <span class="right">${t.reports} of ${t.slots} reports · ${t.paid} paid</span>
      </a>`,
  );
  $("#lists").innerHTML = [
    block("Payouts", paid, `Nothing yet. <a href="/tests">Take a test</a> to earn your first.`),
    block("Waiting for approval", waiting, "No reports waiting."),
    block("Tests you posted", mine, `None yet. <a href="/new">Post a test</a>.`),
  ].join("");
} catch (err) {
  $("#lists").innerHTML = `<p class="error">${esc(err.message)}</p>`;
}
