// The list of tests anyone can take: real ones first, then the samples.
import { $, ago, api, esc, initChrome, money } from "/js/lib.js";

initChrome();

// Each card sits in a plain cell that does the fade-in: moving the card
// itself would draw its hatched shadow on top of it.
function card(t, i) {
  const full = !t.isSample && t.slotsLeft <= 0;
  const spots = t.isSample ? "Paid as soon as you send" : full ? "Full" : `${t.slotsLeft} of ${t.slots} spots left`;
  return `
    <div class="cell" style="--i: ${Math.min(i, 8)}">
      <a class="card hatched test-card" href="/t/${esc(t.id)}">
        <div class="slip-top">
          <span class="reward">${money(t.reward, t.asset)}</span>
          <span class="small ${full ? "copper" : "muted"}">${spots}</span>
        </div>
        <h3>${esc(t.appName)}</h3>
        <p class="muted">${esc(t.pitch)}</p>
        <div class="foot"><span>by ${esc(t.owner)}</span>${t.isSample ? `<span class="tag">Sample</span>` : `<span>${esc(ago(t.createdAt))}</span>`}</div>
      </a>
    </div>`;
}

try {
  const tests = await api("tests");
  const real = tests.filter((t) => !t.isSample);
  // Open tests first, newest first within each group.
  const sorted = [...real.filter((t) => t.slotsLeft > 0), ...real.filter((t) => t.slotsLeft <= 0)];
  $("#tests").innerHTML = sorted.length
    ? sorted.map(card).join("")
    : `<div class="empty">Nobody has posted a real test yet. <a href="/new">Post the first one</a>, or try one of the sample tests below.</div>`;
  $("#samples").innerHTML = tests.filter((t) => t.isSample).map(card).join("");
} catch (err) {
  $("#tests").innerHTML = `<p class="error">${esc(err.message)}</p>`;
}
