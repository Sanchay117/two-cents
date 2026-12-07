// The list of tests anyone can take.
import { $, ago, api, ckb, esc, initChrome } from "/js/lib.js";

initChrome();

function card(t) {
  const full = t.slotsLeft <= 0;
  return `
    <a class="card hatched test-card" href="/t/${esc(t.id)}">
      <div class="slip-top">
        <span class="reward">${ckb(t.reward)} CKB</span>
        <span class="small ${full ? "copper" : "muted"}">${full ? "Full" : `${t.slotsLeft} of ${t.slots} spots left`}</span>
      </div>
      <h3>${esc(t.appName)}</h3>
      <p class="muted">${esc(t.pitch)}</p>
      <div class="foot"><span>by ${esc(t.owner)}</span><span>${esc(ago(t.createdAt))}</span></div>
    </a>`;
}

try {
  const tests = await api("tests");
  // Open tests first, newest first within each group.
  const sorted = [...tests.filter((t) => t.slotsLeft > 0), ...tests.filter((t) => t.slotsLeft <= 0)];
  $("#tests").innerHTML = sorted.length
    ? sorted.map(card).join("")
    : `<div class="empty">No tests are open right now. <a href="/new">Post the first one</a>, or approve the <a href="/#sample">sample report</a> on the home page to see a payout.</div>`;
} catch (err) {
  $("#tests").innerHTML = `<p class="error">${esc(err.message)}</p>`;
}
