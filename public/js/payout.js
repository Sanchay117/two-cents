// A payout's receipt, and what happened on the Fiber side to make it.
import { $, api, esc, explorerTx, initChrome, millis, money, noteHTML, short } from "/js/lib.js";

initChrome();

const id = location.pathname.split("/").pop();

// A few words on the tokens a payout can be in, besides CKB.
const ABOUT = {
  RUSD: ", a dollar stablecoin on CKB",
  cWBTC: ", test bitcoin on CKB made for trying Fiber's token channels",
};

try {
  const { payout: p, channel } = await api(`payouts/${id}`);
  $("#title").textContent = `${p.isDemo ? "Demo payout: " : ""}${money(p.amount, p.asset)} to ${p.tester}`;
  document.title = `${money(p.amount, p.asset)} to ${p.tester} · Two Cents`;

  if (p.status !== "paid") {
    $("#note").innerHTML = `<p class="notice">${p.status === "failed" ? `This payout failed: ${esc(p.error)}` : "This payout hasn't settled yet."}</p>`;
  } else {
    $("#note").innerHTML = noteHTML(p, { link: false });
  }

  const opened = channel?.fundingTx
    ? `The channel itself was opened on chain once, in transaction <a class="mono" href="${explorerTx(channel.fundingTx)}" target="_blank" rel="noopener">${short(channel.fundingTx)}</a>.`
    : "";
  // The tester saved their own node, so the payout went on to it by itself.
  const f = p.forward;
  const node = f ? `<span class="mono">${esc(short(f.payee, 8, 6))}</span>` : "";
  const onward = !f
    ? ""
    : f.status === "paid"
      ? `<li>Then Two Cents sent ${money(f.amount, f.asset, 8)} on to the tester's own node ${node}: what they held, less up to 0.5% kept back for routing fees. It was a keysend payment, addressed to the node itself, so the tester made no invoice. It crossed the public Fiber testnet in ${millis(f.settleMs)}, for ${money(f.fee, f.asset, 8)} in routing fees.</li>`
      : f.status === "pending"
        ? `<li>Two Cents is sending it on to the tester's own node ${node}.</li>`
        : `<li>Sending it on to the tester's own node ${node} didn't go through, so it stays in their Two Cents balance.</li>`;
  $("#how").innerHTML = `
    <div class="card stack">
      <p class="eyebrow">What happened</p>
      <ol class="tasks-list">
        <li>Two Cents' wallet node, which holds testers' balances, made an invoice for ${money(p.amount, p.asset)}${ABOUT[p.asset] ?? ""}.</li>
        <li>The payout node paid it over the ${p.asset === "CKB" ? "" : `${esc(p.asset)} `}Fiber channel between the two nodes. Fiber reported success after ${millis(p.settleMs)}, for a fee of ${money(p.fee, p.asset, 8)}.</li>
        ${onward}
        <li>Nothing was written on chain for ${f?.status === "paid" ? "either payment" : "this payment"}. ${opened}</li>
      </ol>
    </div>
    <details class="card">
      <summary>The raw invoice and hashes</summary>
      <p class="small muted">Payment hash</p><pre>${esc(p.paymentHash)}</pre>
      <p class="small muted">Invoice (Fiber testnet)</p><pre>${esc(p.invoice)}</pre>
      ${channel ? `<p class="small muted">Channel ID</p><pre>${esc(channel.id)}</pre>` : ""}
      ${f?.status === "paid" ? `<p class="small muted">On to the tester's node</p><pre>${esc(f.payee)}</pre><p class="small muted">That payment's hash</p><pre>${esc(f.paymentHash)}</pre>` : ""}
    </details>
    <p class="small"><a href="/">Back to Two Cents</a></p>`;
} catch (err) {
  $("#title").textContent = "Can't find this payout";
  $("#note").innerHTML = `<p class="error">${esc(err.message)}</p>`;
}
